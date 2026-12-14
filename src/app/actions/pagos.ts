"use server";

import crypto from "node:crypto";
import { redirect } from "next/navigation";
import { after } from "next/server";
import QRCode from "qrcode";
import { query, withTransaction } from "@/lib/db";
import { usuarioActual } from "@/lib/session";
import {
  CancelacionFallida,
  cancelarPrestamoTx,
  cuotaEnJudicialTx,
  MENSAJE_JUDICIAL,
  mensajeAntesDeRegistro,
  registrarPagoTx,
} from "@/lib/pagos";
import { aplicarJudicialAutomatico } from "@/lib/judicial";
import { notificarPago } from "@/lib/correo";
import {
  errorEfectivoRecibido,
  errorMontoRecibido,
  parseMontoCentimos,
  type ErroresPago,
  type PagoInput,
} from "@/lib/pagoValidacion";
import { calcularDeuda, type PagoCuota } from "@/lib/mora";
import { puedeCobrar } from "@/lib/prestamos";
import { crearOrdenFlow, flowConfigurado } from "@/lib/flow";
import { proveedorYape } from "@/lib/notipagos";
import { conIgvCentimos } from "@/lib/igv";

export type PagoResultado = { ok: false; mensaje: string; errores?: ErroresPago } | undefined;

const CLAVE_RE = /^[A-Za-z0-9-]{16,64}$/;

export async function registrarPago(
  cuotaId: number,
  entrada: PagoInput & { montoRecibido?: string },
  clave: string,
): Promise<PagoResultado> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!CLAVE_RE.test(String(clave))) return { ok: false, mensaje: "Solicitud no válida. Recargue la página." };

  // Una transferencia la confirma el aviso del banco. A mano solo la aprueba el administrador.
  if (String(entrada?.medio) === "transferencia" && user.rol !== "administrador") {
    return {
      ok: false,
      mensaje: "Las transferencias se confirman solas al llegar el aviso del banco. Si no llega, pida al administrador que la apruebe.",
    };
  }

  // Se valida en el servidor: no basta con que el formulario lo exija.
  const esEfectivo = String(entrada?.medio) === "efectivo";
  const recibido = String(entrada?.montoRecibido ?? "");
  // Todo pago lleva IGV (18 %): el monto se aplica a la deuda y el cliente paga monto + IGV. Lo
  // recibido (efectivo en ventanilla o lo que figura en la cuenta) se compara con ese total.
  const montoBaseC = parseMontoCentimos(String(entrada?.monto ?? ""));
  const totalConIgv =
    montoBaseC === null ? String(entrada?.monto ?? "") : (conIgvCentimos(montoBaseC).total / 100).toFixed(2);
  const error = esEfectivo
    ? errorEfectivoRecibido(recibido, totalConIgv)
    : errorMontoRecibido(recibido, totalConIgv);
  if (error) return { ok: false, mensaje: error, errores: { montoRecibido: error } };
  const efectivoRecibido = esEfectivo && recibido.trim() ? parseMontoCentimos(recibido) : null;

  let destino: string;
  try {
    const r = await withTransaction(async (q) =>
      // Un préstamo en vía judicial no se cobra desde el sistema.
      (await cuotaEnJudicialTx(q, Number(cuotaId)))
        ? { ok: false as const, mensaje: MENSAJE_JUDICIAL }
        : registrarPagoTx(
            q,
            { id: user.id, rol: user.rol, agenciaId: user.agenciaId },
            Number(cuotaId),
            {
              monto: String(entrada?.monto ?? ""),
              medio: String(entrada?.medio ?? ""),
              referencia: String(entrada?.referencia ?? ""),
            },
            clave,
            efectivoRecibido,
          ),
        );
    if (!r.ok) return r;
    destino = `/prestamos/${r.solicitudId}/comprobante/${r.pagoId}`;
    // Ya confirmado el pago, el correo sale después de responder: el cajero no espera al servidor de
    // correo y un fallo del correo nunca afecta al pago.
    if (!r.repetido) {
      const pagoId = r.pagoId;
      after(() => notificarPago(pagoId));
    }
  } catch (err) {
    // Mismo formulario enviado dos veces a la vez: el segundo choca con la clave única.
    if ((err as { code?: string }).code === "23505") {
      const p = await query<{ id: number; solicitud_id: number }>(
        "SELECT id, solicitud_id FROM pagos WHERE clave = $1",
        [clave],
      ).catch(() => []);
      if (p[0]) redirect(`/prestamos/${p[0].solicitud_id}/comprobante/${p[0].id}`);
    }
    console.error("registrarPago:", err);
    return {
      ok: false,
      mensaje: "No se pudo registrar el pago por un error del sistema. Verifique si ya quedó registrado antes de reintentar.",
    };
  }
  redirect(destino);
}

export async function crearIntencionPago(datos: {
  cuotaId: number;
  montoCentimos: number;
  medio: "yape" | "transferencia";
}) {
  const usuario = await usuarioActual();
  if (!usuario || usuario.rol === "dueno" || !usuario.agenciaId) {
    return { ok: false as const, mensaje: "No tienes permiso para cobrar cuotas." };
  }

  if (!Number.isInteger(datos.cuotaId) || datos.cuotaId <= 0) {
    return { ok: false as const, mensaje: "Cuota no válida." };
  }
  if (!Number.isInteger(datos.montoCentimos) || datos.montoCentimos <= 0) {
    return { ok: false as const, mensaje: "El monto a cobrar debe ser mayor a S/ 0.00." };
  }

  const qrBase = process.env.YAPE_QR_BASE?.trim();
  // Con YAPE_PROVEEDOR=notipagos se muestra el QR propio de Yape y el pago se confirma con el aviso
  // de NotiPagos; si no, se usa Flow cuando está configurado (comportamiento anterior).
  const yapeNotipagos = datos.medio === "yape" && proveedorYape(process.env) === "notipagos";
  const usaFlow = datos.medio === "yape" && !yapeNotipagos && flowConfigurado();
  if (yapeNotipagos && !qrBase) {
    return {
      ok: false as const,
      mensaje: "Falta configurar YAPE_QR_BASE (el texto del QR de Yape) para cobrar con NotiPagos.",
    };
  }
  if (datos.medio === "yape" && !usaFlow && !qrBase) {
    return {
      ok: false as const,
      mensaje: "Falta configurar Flow (FLOW_API_KEY, FLOW_SECRET_KEY, FLOW_API_URL, FLOW_APP_URL) o YAPE_QR_BASE.",
    };
  }

  // Si el préstamo ya cumplió un año sin pagar, pasa a vía judicial antes de cobrar.
  await aplicarJudicialAutomatico(query, { cuotaId: datos.cuotaId });
  const cuotas = await query<{
    id: number;
    total: string;
    vencimiento: string;
    estado: string;
    solicitud_id: number;
    agencia_id: number;
    sol_estado: string;
    judicial: boolean;
    fecha_registro: string | null;
    numero: number;
    codigo: string;
    correo: string;
  }>(
    `SELECT cu.id, cu.total, to_char(cu.vencimiento, 'YYYY-MM-DD') AS vencimiento,
            cu.estado, cu.solicitud_id, s.agencia_id, s.estado AS sol_estado,
            s.judicial_en IS NOT NULL AS judicial, to_char(s.fecha_registro, 'YYYY-MM-DD') AS fecha_registro,
            cu.numero, s.codigo, s.correo
     FROM cuotas cu
     JOIN solicitudes s ON s.id = cu.solicitud_id
     WHERE cu.id = $1`,
    [datos.cuotaId],
  );

  const cu = cuotas[0];
  if (!cu || cu.sol_estado !== "Aprobada") {
    return { ok: false as const, mensaje: "La cuota ya no existe." };
  }
  if (!puedeCobrar(usuario, cu.agencia_id)) {
    return { ok: false as const, mensaje: "Solo puedes cobrar préstamos de tu sucursal." };
  }
  if (cu.judicial) return { ok: false as const, mensaje: MENSAJE_JUDICIAL };
  if (cu.estado === "Pagada") {
    return { ok: false as const, mensaje: "Esta cuota ya está pagada." };
  }

  const hoy = (
    await query<{ hoy: string }>(
      "SELECT to_char((now() AT TIME ZONE 'America/Lima')::date, 'YYYY-MM-DD') AS hoy",
    )
  )[0].hoy;
  if (cu.fecha_registro && hoy < cu.fecha_registro) {
    return { ok: false as const, mensaje: mensajeAntesDeRegistro(cu.fecha_registro) };
  }

  const prev = await query<{ fecha: string; monto: string }>(
    "SELECT to_char(fecha_pago, 'YYYY-MM-DD') AS fecha, monto FROM pagos WHERE cuota_id = $1 ORDER BY id",
    [datos.cuotaId],
  );
  const pagosPrevios: PagoCuota[] = prev.map((p) => ({ fecha: p.fecha, monto: Number(p.monto) }));
  const deudaActual = calcularDeuda(cu.vencimiento, Number(cu.total), pagosPrevios, hoy);
  if (deudaActual.pagada) {
    return { ok: false as const, mensaje: "Esta cuota ya está pagada." };
  }

  const deudaC = Math.round(deudaActual.deuda * 100);
  if (datos.montoCentimos > deudaC) {
    return {
      ok: false as const,
      mensaje: `El monto supera la deuda actual (S/ ${(deudaC / 100).toFixed(2)}).`,
    };
  }

  const clave = crypto.randomUUID();
  const montoDecimal = (datos.montoCentimos / 100).toFixed(2);
  // El cliente paga la cuota más el IGV (18 %); a la cuota se aplica solo montoDecimal.
  const { igv: igvC, total: totalC } = conIgvCentimos(datos.montoCentimos);
  const igvDecimal = (igvC / 100).toFixed(2);

  await query(
    `UPDATE intenciones_pago
     SET estado = 'CANCELADA'
     WHERE cuota_id = $1 AND estado = 'PENDIENTE'`,
    [datos.cuotaId],
  );

  const filas = await query<{ id: number }>(
    `INSERT INTO intenciones_pago
       (cuota_id, solicitud_id, agencia_id, creado_por, medio, monto, igv, clave_idempotencia, expira_en)
     VALUES ($1, $2, $3, $4, $5, $6::numeric(12,2), $7::numeric(12,2), $8,
             now() + CASE WHEN $5::text = 'transferencia' THEN interval '30 minutes' ELSE interval '15 minutes' END)
     RETURNING id`,
    [
      datos.cuotaId,
      cu.solicitud_id,
      usuario.agenciaId,
      usuario.id,
      datos.medio,
      montoDecimal,
      igvDecimal,
      clave,
    ],
  );

  // Yape con Flow: se crea la orden y el cliente paga en el checkout de Flow (QR con monto fijo).
  // La orden de Flow cobra la cuota + IGV.
  let flowUrl: string | null = null;
  if (usaFlow) {
    try {
      const orden = await crearOrdenFlow({
        intencionId: filas[0].id,
        monto: totalC / 100,
        descripcion: `Cuota ${cu.numero} - ${cu.codigo}`,
        email: cu.correo,
      });
      flowUrl = `${orden.url}?token=${orden.token}`;
    } catch (err) {
      console.error("crearIntencionPago (Flow):", err);
      if (!qrBase) {
        await query("UPDATE intenciones_pago SET estado = 'CANCELADA' WHERE id = $1", [filas[0].id]);
        const detalle = err instanceof Error ? err.message : "error desconocido";
        return { ok: false as const, mensaje: `No se pudo generar el cobro con Flow. ${detalle}` };
      }
      // Respaldo: si Flow falla pero hay QR manual configurado, se sigue con el QR manual.
    }
  }

  const qrDataUrl =
    datos.medio === "yape" && !flowUrl && qrBase
      ? await QRCode.toDataURL(qrBase, { width: 260, margin: 2 })
      : null;

  return {
    ok: true as const,
    intencionId: filas[0].id,
    // montoMostrar es lo que se aplica a la cuota; el cliente paga además el IGV (totalCobrar).
    montoMostrar: montoDecimal,
    igvMostrar: igvDecimal,
    totalCobrar: (totalC / 100).toFixed(2),
    flowUrl,
    qrDataUrl,
    // Solo se promete confirmación automática si el webhook de NotiPagos tiene su secreto.
    confirmacionAutomatica: yapeNotipagos && Boolean(process.env.NOTIPAGOS_WEBHOOK_SECRET?.trim()),
    claveIdempotencia: clave,
    cuentaBanco: process.env.CUENTA_BANCARIA_INFO ?? "Cuenta bancaria no configurada",
  };
}
export type CancelacionResultado = { ok: false; mensaje: string; errores?: ErroresPago } | undefined;

/**
 * "Pagar todo el préstamo" en efectivo: registra un pago por cada cuota elegida (las `cantidad` más
 * antiguas, con mora e interés) en una sola transacción y lleva al resumen. Sin `cantidad`, paga todas.
 */
export async function cancelarPrestamo(
  solicitudId: number,
  totalVisto: string,
  recibido: string,
  clave: string,
  cantidad?: number,
): Promise<CancelacionResultado> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!CLAVE_RE.test(String(clave))) return { ok: false, mensaje: "Solicitud no válida. Recargue la página." };
  const totalC = parseMontoCentimos(String(totalVisto ?? ""));
  if (totalC === null) return { ok: false, mensaje: "Total no válido. Recargue la página." };
  const error = errorEfectivoRecibido(String(recibido ?? ""), String(totalVisto ?? ""));
  if (error) return { ok: false, mensaje: error, errores: { montoRecibido: error } };
  const recibidoC = String(recibido ?? "").trim() ? parseMontoCentimos(String(recibido)) : null;
  // Llega del navegador: se valida aquí y de nuevo contra las cuotas pendientes reales.
  const n = cantidad === undefined || cantidad === null ? null : Number(cantidad);
  if (n !== null && (!Number.isInteger(n) || n < 1)) {
    return { ok: false, mensaje: "Cantidad de cuotas no válida. Recargue la página." };
  }

  let destino: string;
  try {
    const r = await withTransaction((q) =>
      cancelarPrestamoTx(
        q,
        { id: user.id, rol: user.rol, agenciaId: user.agenciaId },
        Number(solicitudId),
        totalC,
        clave,
        recibidoC,
        n,
      ),
    );
    if (!r.ok) return r;
    const recibidoParam = recibidoC !== null ? `&recibido=${(recibidoC / 100).toFixed(2)}` : "";
    destino = `/prestamos/${r.solicitudId}/cancelacion?pagos=${r.pagoIds.join(",")}${recibidoParam}`;
    if (!r.repetido) {
      const ids = r.pagoIds;
      after(async () => {
        for (const id of ids) await notificarPago(id);
      });
    }
  } catch (err) {
    if (err instanceof CancelacionFallida) return { ok: false, mensaje: `No se registró ningún pago. ${err.message}` };
    console.error("cancelarPrestamo:", err);
    return {
      ok: false,
      mensaje: "No se pudo registrar por un error del sistema. Verifique si ya quedó registrado antes de reintentar.",
    };
  }
  redirect(destino);
}
