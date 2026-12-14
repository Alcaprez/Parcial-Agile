import crypto from "node:crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";
import { registrarPagoTx } from "@/lib/pagos";
import { notificarPago } from "@/lib/correo";

type UsuarioTx = Parameters<typeof registrarPagoTx>[1];

interface EventoPagoNormalizado {
  medio: "yape" | "transferencia";
  montoCentimos: number;
  referencia: string;
  pagador?: string;
}

function compararSeguro(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizarReferencia(raw: string, prefijo: string): string {
  // Cumple la validación de pagoValidacion.ts (6–30 caracteres alfanuméricos o guiones)
  const limpio = raw.replace(/[^A-Za-z0-9-]/g, "").slice(0, 30);
  if (limpio.length >= 6) return limpio;
  const fallback = `${prefijo}-${Date.now().toString(36).toUpperCase()}`;
  return fallback.slice(0, 30);
}

function parsearMontoACentimos(valor: unknown): number | null {
  if (typeof valor === "number" && Number.isFinite(valor)) {
    return Math.round(valor * 100);
  }
  if (typeof valor === "string") {
    const normalizado = valor.replace(/[^\d.,]/g, "").replace(",", ".");
    const num = Number.parseFloat(normalizado);
    if (Number.isFinite(num) && num > 0) return Math.round(num * 100);
  }
  return null;
}

function verificarYNormalizar(
  req: NextRequest,
  rawBody: string
): EventoPagoNormalizado | null {
  const origen = req.nextUrl.searchParams.get("origen"); // "notipagos" | "gmail"

  // 1) Google Apps Script (Transferencia bancaria por correo)
  if (origen === "gmail") {
    const secreto = process.env.WEBHOOK_GMAIL_SECRET ?? "";
    const token = req.headers.get("x-webhook-secret") ?? "";
    if (!secreto || !compararSeguro(token, secreto)) return null;

    const data = JSON.parse(rawBody) as Record<string, unknown>;
    const montoCentimos = parsearMontoACentimos(data.monto);
    if (!montoCentimos) return null;

    return {
      medio: "transferencia",
      montoCentimos,
      referencia: sanitizarReferencia(String(data.referencia ?? ""), "TRF"),
      pagador: typeof data.banco === "string" ? data.banco : undefined,
    };
  }

  // 2) NotiPagos (Yape / Plin desde Android)
  const secretoNotipagos = process.env.NOTIPAGOS_WEBHOOK_SECRET ?? "";
  const firmaRecibida =
    req.headers.get("x-notipagos-signature") ??
    req.headers.get("x-signature") ??
    req.headers.get("x-hub-signature-256") ??
    "";

  // Sin secreto configurado se rechaza todo (antes se aceptaba cualquier POST sin firma).
  if (!secretoNotipagos) return null;
  const esperadaHex = crypto
    .createHmac("sha256", secretoNotipagos)
    .update(rawBody)
    .digest("hex");
  const firmaLimpia = firmaRecibida.replace(/^sha256=/i, "");
  if (!compararSeguro(firmaLimpia, esperadaHex)) return null;

  const data = JSON.parse(rawBody) as Record<string, unknown>;
  const montoCentimos = parsearMontoACentimos(data.monto ?? data.amount ?? data.valor);
  if (!montoCentimos) return null;

  const appOrigen = String(data.app ?? data.billetera ?? data.provider ?? "yape").toLowerCase();
  const medio: "yape" | "transferencia" = appOrigen.includes("yape") ? "yape" : "transferencia";
  const refRaw = String(data.codigo_operacion ?? data.operation_id ?? data.id ?? "");

  return {
    medio,
    montoCentimos,
    referencia: sanitizarReferencia(refRaw, medio === "yape" ? "YAPE" : "PLIN"),
    pagador: typeof data.remitente === "string" ? data.remitente : undefined,
  };
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();

  if (process.env.WEBHOOK_DEBUG === "true") {
    console.log("[webhook pagos]", req.nextUrl.searchParams.get("origen"), rawBody);
  }

  let evento: EventoPagoNormalizado | null = null;
  try {
    evento = verificarYNormalizar(req, rawBody);
  } catch {
    return NextResponse.json({ ok: false, error: "Payload inválido" }, { status: 400 });
  }

  if (!evento) {
    return NextResponse.json({ ok: false, error: "No autorizado o monto inválido" }, { status: 401 });
  }

  const montoDecimal = (evento.montoCentimos / 100).toFixed(2);

  try {
    const resultado = await withTransaction(async (q) => {
      const intenciones = await q<{
        id: number;
        cuota_id: number;
        creado_por: number;
        clave_idempotencia: string;
        medio: "yape" | "transferencia";
      }>(
        `SELECT id, cuota_id, creado_por, clave_idempotencia, medio
         FROM intenciones_pago
         WHERE estado = 'PENDIENTE'
           AND medio = $1
           AND monto = $2::numeric(12,2)
           AND expira_en > now()
         ORDER BY creado_en DESC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        [evento.medio, montoDecimal]
      );

      if (intenciones.length === 0) {
        return { conciliado: false as const, motivo: "Sin intención pendiente coincidente" };
      }

      const intencion = intenciones[0];

      const usuarios = await q<{
        id: number;
        rol: UsuarioTx["rol"];
        agencia_id: number | null;
      }>(
        `SELECT id, rol, agencia_id FROM usuarios WHERE id = $1 AND activo = true`,
        [intencion.creado_por]
      );

      if (usuarios.length === 0) {
        return { conciliado: false as const, motivo: "Usuario creador inactivo" };
      }

      const userTx: UsuarioTx = {
        id: usuarios[0].id,
        rol: usuarios[0].rol,
        agenciaId: usuarios[0].agencia_id,
      };

      const registro = await registrarPagoTx(
        q,
        userTx,
        intencion.cuota_id,
        {
          monto: montoDecimal,
          medio: intencion.medio,
          referencia: evento.referencia,
        },
        intencion.clave_idempotencia
      );

      if (!registro.ok) {
        return { conciliado: false as const, motivo: registro.mensaje };
      }

      await q(
        `UPDATE intenciones_pago
         SET estado = 'PAGADA', pago_id = $1, referencia_recibida = $2
         WHERE id = $3`,
        [registro.pagoId, evento.referencia, intencion.id]
      );

      return {
        conciliado: true as const,
        pagoId: registro.pagoId,
        comprobante: registro.comprobante,
        nuevo: !registro.repetido,
      };
    });

    // El correo sale después de responder: los avisos de pago exigen respuesta rápida.
    if (resultado.conciliado && resultado.nuevo) {
      const pagoId = resultado.pagoId;
      after(() => notificarPago(pagoId));
    }
    return NextResponse.json({ ok: true, ...resultado });
  } catch (err) {
    console.error("[webhook pagos] error:", err);
    return NextResponse.json({ ok: false, error: "Error interno" }, { status: 500 });
  }
}