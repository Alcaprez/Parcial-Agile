import crypto from "node:crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";
import { registrarPagoTx } from "@/lib/pagos";
import { notificarPago } from "@/lib/correo";
import { interpretarEventoNotipagos, verificarFirmaNotipagos } from "@/lib/notipagos";
import { procesarAvisoYapeTx } from "@/lib/yapes";
import { interpretarConstancia } from "@/lib/constancias";
import { registrarConstanciaTx } from "@/lib/transferencias";

type UsuarioTx = Parameters<typeof registrarPagoTx>[1];

interface EventoPagoNormalizado {
  medio: "yape" | "transferencia";
  montoCentimos: number;
  referencia: string;
  pagador?: string;
  /** Hora del pago según el aviso: solo se concilia con cobros creados antes de esa hora. */
  fechaPago?: string | null;
}

/** null = no autorizado (401); "omitir" = aviso válido que no registra pago (200). */
type Verificacion = null | { tipo: "omitir"; motivo: string } | { tipo: "pago"; evento: EventoPagoNormalizado };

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

function verificarYNormalizar(req: NextRequest, rawBody: string): Verificacion {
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
      tipo: "pago",
      evento: {
        medio: "transferencia",
        montoCentimos,
        referencia: sanitizarReferencia(String(data.referencia ?? ""), "TRF"),
        pagador: typeof data.banco === "string" ? data.banco : undefined,
      },
    };
  }

  // 2) NotiPagos (Yape desde la app Android), formato de su documentación oficial.
  if (origen === "notipagos") {
    const secreto = process.env.NOTIPAGOS_WEBHOOK_SECRET ?? "";
    const firma = req.headers.get("x-notipagos-firma") ?? "";
    // Sin secreto configurado o con firma inválida o vieja (más de 5 minutos) se rechaza.
    if (!verificarFirmaNotipagos(firma, rawBody, secreto)) return null;

    const ev = interpretarEventoNotipagos(JSON.parse(rawBody));
    if (ev.tipo === "prueba") return { tipo: "omitir", motivo: "Evento de prueba de NotiPagos" };
    if (ev.tipo === "ignorado") return { tipo: "omitir", motivo: ev.motivo };
    return {
      tipo: "pago",
      evento: {
        medio: "yape",
        montoCentimos: ev.montoCentimos,
        referencia: ev.referencia,
        pagador: ev.remitente ?? undefined,
        fechaPago: ev.fechaNotif,
      },
    };
  }

  return null;
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();

  // Constancia de transferencia reenviada por el cliente (script de Gmail). No es un pago: queda
  // "por verificar" hasta que el administrador la compare con su banco.
  if (req.nextUrl.searchParams.get("origen") === "constancia") {
    const secreto = process.env.WEBHOOK_GMAIL_SECRET ?? "";
    const token = req.headers.get("x-webhook-secret") ?? "";
    if (!secreto || !compararSeguro(token, secreto)) {
      return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 401 });
    }
    let leida: ReturnType<typeof interpretarConstancia>;
    try {
      leida = interpretarConstancia(JSON.parse(rawBody));
    } catch {
      return NextResponse.json({ ok: false, error: "Payload inválido" }, { status: 400 });
    }
    if (!leida.ok) return NextResponse.json({ ok: false, error: leida.motivo }, { status: 400 });
    const constancia = leida.constancia;
    try {
      const r = await withTransaction((q) => registrarConstanciaTx(q, constancia));
      return NextResponse.json({ ok: true, ...r });
    } catch (err) {
      console.error("[webhook pagos] constancia:", err);
      return NextResponse.json({ ok: false, error: "Error interno" }, { status: 500 });
    }
  }

  if (process.env.WEBHOOK_DEBUG === "true") {
    console.log("[webhook pagos]", req.nextUrl.searchParams.get("origen"), rawBody);
  }

  let verificacion: Verificacion = null;
  try {
    verificacion = verificarYNormalizar(req, rawBody);
  } catch {
    return NextResponse.json({ ok: false, error: "Payload inválido" }, { status: 400 });
  }

  if (!verificacion) {
    return NextResponse.json({ ok: false, error: "No autorizado o monto inválido" }, { status: 401 });
  }
  // Aviso auténtico que no corresponde a un cobro (prueba, Plin, otra moneda): se responde 200 para
  // que el proveedor no lo reintente.
  if (verificacion.tipo === "omitir") {
    return NextResponse.json({ ok: true, conciliado: false, motivo: verificacion.motivo });
  }
  const evento = verificacion.evento;

  // Yape (NotiPagos): se guarda siempre y se aplica sin adivinar; montos distintos incluidos.
  if (evento.medio === "yape") {
    try {
      const r = await withTransaction((q) =>
        procesarAvisoYapeTx(q, {
          montoCentimos: evento.montoCentimos,
          referencia: evento.referencia,
          remitente: evento.pagador ?? null,
          fechaPago: evento.fechaPago ?? null,
        }),
      );
      if (r.conciliado && r.nuevo) {
        const pagoId = r.pagoId;
        after(() => notificarPago(pagoId));
      }
      return NextResponse.json({ ok: true, ...r });
    } catch (err) {
      // 500 para que NotiPagos reintente: el aviso no quedó guardado.
      console.error("[webhook pagos] yape:", err);
      return NextResponse.json({ ok: false, error: "Error interno" }, { status: 500 });
    }
  }

  const montoDecimal = (evento.montoCentimos / 100).toFixed(2);

  try {
    const resultado = await withTransaction(async (q) => {
      // El mismo aviso puede llegar más de una vez (reintentos): se procesa una sola vez.
      await q("SELECT pg_advisory_xact_lock(hashtext($1))", [`aviso:${evento.medio}:${evento.referencia}`]);
      const yaUsado = await q(
        `SELECT 1 FROM pagos WHERE medio = $1 AND referencia = $2
         UNION ALL
         SELECT 1 FROM intenciones_pago WHERE medio = $1 AND referencia_recibida = $2
         LIMIT 1`,
        [evento.medio, evento.referencia],
      );
      if (yaUsado.length > 0) {
        return { conciliado: false as const, motivo: "Aviso ya procesado" };
      }

      const intenciones = await q<{
        id: number;
        cuota_id: number;
        creado_por: number;
        clave_idempotencia: string;
        medio: "yape" | "transferencia";
        monto: string;
        igv: string;
      }>(
        // El aviso trae lo que pagó el cliente: la cuota más su IGV (18 %).
        `SELECT id, cuota_id, creado_por, clave_idempotencia, medio, monto, igv
         FROM intenciones_pago
         WHERE estado = 'PENDIENTE'
           AND medio = $1
           AND monto + igv = $2::numeric(12,2)
           AND expira_en > now()
           AND ($3::timestamptz IS NULL OR creado_en <= $3::timestamptz + interval '2 minutes')
         ORDER BY creado_en DESC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        [evento.medio, montoDecimal, evento.fechaPago ?? null]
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
          // A la cuota se aplica el monto de la intención (sin IGV); el IGV queda en el pago.
          monto: Number(intencion.monto).toFixed(2),
          medio: intencion.medio,
          referencia: evento.referencia,
        },
        intencion.clave_idempotencia,
        null,
        Math.round(Number(intencion.igv) * 100),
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