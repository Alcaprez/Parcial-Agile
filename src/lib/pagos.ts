import type { QueryResultRow } from "pg";
import { calcularDeuda, type PagoCuota } from "./mora";
import {
  normalizarPago,
  parseMontoCentimos,
  validarPago,
  type ErroresPago,
  type PagoInput,
} from "./pagoValidacion";
import { puedeCobrar, type UsuarioLista } from "./prestamos";
import { bloquearCaja, cajaCerrada } from "./caja";
import { elegirCuotas, planCancelacion } from "./cancelacion";
import { igvDe } from "./igv";

type Q = <R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) => Promise<R[]>;

export type RegistroPago =
  | { ok: true; pagoId: number; solicitudId: number; comprobante: string; repetido?: boolean }
  | { ok: false; mensaje: string; errores?: ErroresPago };

const soles2 = (c: number) => (c / 100).toFixed(2);

/**
 * Registra un pago de cuota dentro de una transacción ya abierta.
 * - Bloquea el préstamo y la cuota para serializar cobros y evitar saltos de orden.
 * - Recalcula la deuda (mora incluida) con la hora de Lima del servidor de BD.
 * - Aplica el pago primero a la mora y luego al saldo de la cuota.
 * - `clave` evita duplicar el cobro si se envía dos veces el mismo formulario.
 */
/** Un préstamo en vía judicial no se cobra desde el sistema (ni cuota, ni varias, ni cobro digital nuevo). */
export const MENSAJE_JUDICIAL = "Este préstamo está en vía judicial: sus cuotas no se cobran desde el sistema.";

/**
 * true si la cuota es de un préstamo en vía judicial. Bloquea el préstamo (FOR UPDATE) para que no
 * pase a vía judicial a mitad del cobro. Se usa en los cobros que inicia el agente; los pagos que
 * ya estaban en camino (Yape o transferencia de un cobro creado antes) se siguen registrando.
 */
export async function cuotaEnJudicialTx(q: Q, cuotaId: number): Promise<boolean> {
  const r = await q<{ judicial: boolean }>(
    `SELECT s.judicial_en IS NOT NULL AS judicial
       FROM cuotas cu JOIN solicitudes s ON s.id = cu.solicitud_id
      WHERE cu.id = $1
      FOR UPDATE OF s`,
    [cuotaId],
  );
  return r[0]?.judicial ?? false;
}

export async function registrarPagoTx(
  q: Q,
  user: UsuarioLista & { id: number },
  cuotaId: number,
  entrada: PagoInput,
  clave: string,
  /** Efectivo: céntimos entregados por el cliente en ventanilla (opcional). */
  efectivoRecibido: number | null = null,
  /**
   * IGV en céntimos cuando ya viene separado de lo que pagó el cliente (Yape o transferencia por un
   * total que no cuadra al céntimo con el 18 %). Si es null, se calcula: 18 % del monto.
   */
  igvSeparadoC: number | null = null,
): Promise<RegistroPago> {
  if (!Number.isInteger(cuotaId) || cuotaId <= 0) return { ok: false, mensaje: "Cuota no válida." };
  if (user.rol !== "agente" && user.rol !== "administrador") {
    return { ok: false, mensaje: "Solo el agente o el administrador de la sucursal pueden registrar pagos." };
  }

  // Reintento del mismo envío: devolver el pago ya registrado.
  const previo = await q<{ id: number; solicitud_id: number; comprobante: string; cuota_id: number }>(
    "SELECT id, solicitud_id, comprobante, cuota_id FROM pagos WHERE clave = $1",
    [clave],
  );
  if (previo[0]) {
    if (previo[0].cuota_id !== cuotaId) return { ok: false, mensaje: "Solicitud de pago no válida." };
    return {
      ok: true,
      pagoId: previo[0].id,
      solicitudId: previo[0].solicitud_id,
      comprobante: previo[0].comprobante,
      repetido: true,
    };
  }

  const cuotaRef = await q<{ solicitud_id: number }>(
    "SELECT solicitud_id FROM cuotas WHERE id = $1",
    [cuotaId],
  );
  if (!cuotaRef[0]) return { ok: false, mensaje: "La cuota ya no existe." };

  // Serializa todos los pagos del préstamo antes de bloquear una cuota específica.
  const solicitudes = await q<{ id: number; agencia_id: number; estado: string; cliente_id: number }>(
    "SELECT id, agencia_id, estado, cliente_id FROM solicitudes WHERE id = $1 FOR UPDATE",
    [cuotaRef[0].solicitud_id],
  );
  const solicitud = solicitudes[0];
  if (!solicitud || solicitud.estado !== "Aprobada") {
    return { ok: false, mensaje: "La cuota ya no existe." };
  }
  if (!puedeCobrar(user, solicitud.agencia_id)) {
    return { ok: false, mensaje: "Solo puede registrar pagos de préstamos de su sucursal." };
  }

  const hoy = (
    await q<{ hoy: string }>("SELECT to_char((now() AT TIME ZONE 'America/Lima')::date, 'YYYY-MM-DD') AS hoy")
  )[0].hoy;
  await cerrarCuotasCubiertas(q, solicitud.id, hoy);

  const c = await q<{
    id: number;
    numero: number;
    total: string;
    vencimiento: string;
    estado: string;
    solicitud_id: number;
  }>(
    `SELECT cu.id, cu.numero, cu.total, to_char(cu.vencimiento, 'YYYY-MM-DD') AS vencimiento, cu.estado,
            cu.solicitud_id
       FROM cuotas cu
      WHERE cu.id = $1 AND cu.solicitud_id = $2
      FOR UPDATE OF cu`,
    [cuotaId, solicitud.id],
  );
  const cu = c[0];
  if (!cu) return { ok: false, mensaje: "La cuota ya no existe." };
  if (cu.estado === "Pagada") return { ok: false, mensaje: "Esta cuota ya está pagada." };

  const primeraPendiente = await q<{ numero: number }>(
    "SELECT numero FROM cuotas WHERE solicitud_id = $1 AND estado <> 'Pagada' ORDER BY numero LIMIT 1",
    [cu.solicitud_id],
  );
  if (primeraPendiente[0] && primeraPendiente[0].numero !== cu.numero) {
    return {
      ok: false,
      mensaje: `Debe pagar primero la cuota ${primeraPendiente[0].numero}.`,
    };
  }

  const prev = await q<{ fecha: string; monto: string }>(
    "SELECT to_char(fecha_pago, 'YYYY-MM-DD') AS fecha, monto FROM pagos WHERE cuota_id = $1 ORDER BY id",
    [cuotaId],
  );
  const pagos: PagoCuota[] = prev.map((p) => ({ fecha: p.fecha, monto: Number(p.monto) }));
  const antes = calcularDeuda(cu.vencimiento, Number(cu.total), pagos, hoy);
  if (antes.pagada) return { ok: false, mensaje: "Esta cuota ya está pagada." };

  const deudaC = Math.round(antes.deuda * 100);
  const datos = normalizarPago(entrada);
  const errores = validarPago(datos, deudaC);
  if (Object.keys(errores).length > 0) {
    return { ok: false, mensaje: "Revise los datos del pago.", errores };
  }

  // Un número de operación respalda un solo pago. El candado evita que dos cobros simultáneos lo usen.
  if (datos.medio !== "efectivo") {
    await q("SELECT pg_advisory_xact_lock(hashtext($1))", [`${datos.medio}:${datos.referencia}`]);
    const usado = await q<{ comprobante: string }>(
      "SELECT comprobante FROM pagos WHERE medio = $1 AND referencia = $2 LIMIT 1",
      [datos.medio, datos.referencia],
    );
    if (usado[0]) {
      const error = `Ese número de operación ya se usó en el comprobante ${usado[0].comprobante}.`;
      return { ok: false, mensaje: error, errores: { referencia: error } };
    }
  }
  // Con la caja del día ya cerrada (arqueo hecho), no se aceptan más cobros en efectivo.
  if (datos.medio === "efectivo") {
    await bloquearCaja(q, user.id, hoy);
    if (await cajaCerrada(q, user.id, hoy)) {
      return { ok: false, mensaje: "Su caja de hoy ya está cerrada: no puede registrar más cobros en efectivo." };
    }
  }
  const montoC = parseMontoCentimos(datos.monto) as number;
  const moraC = Math.min(montoC, Math.round(antes.mora * 100));
  const cuotaC = montoC - moraC;
  // Todo pago lleva IGV (18 %) aparte: el monto se aplica a la deuda y el cliente paga monto + IGV.
  const igvC = igvSeparadoC ?? igvDe(montoC);
  const recibidoC = datos.medio === "efectivo" ? efectivoRecibido : null;
  if (recibidoC !== null && recibidoC < montoC + igvC) {
    const error = "El monto recibido no puede ser menor al total a pagar (con IGV).";
    return { ok: false, mensaje: error, errores: { montoRecibido: error } };
  }

  const ins = await q<{ id: number; comprobante: string }>(
    `INSERT INTO pagos
       (cuota_id, solicitud_id, agencia_id, monto, mora_aplicada, cuota_aplicada,
        medio, referencia, fecha_pago, registrado_por, clave, efectivo_recibido, igv)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10,$11,$12,$13)
     RETURNING id, comprobante`,
    [
      cuotaId,
      cu.solicitud_id,
      solicitud.agencia_id,
      soles2(montoC),
      soles2(moraC),
      soles2(cuotaC),
      datos.medio,
      datos.medio === "efectivo" ? null : datos.referencia,
      hoy,
      user.id,
      clave,
      recibidoC === null ? null : soles2(recibidoC),
      soles2(igvC),
    ],
  );

  const despues = calcularDeuda(
    cu.vencimiento,
    Number(cu.total),
    [...pagos, { fecha: hoy, monto: montoC / 100 }],
    hoy,
  );
  if (despues.pagada) {
    await q("UPDATE cuotas SET estado = 'Pagada', pagada_en = $2::date WHERE id = $1", [cuotaId, hoy]);
  }
  // Si ya no debe nada vencido, el cliente vuelve a "En Orden".
  await q("SELECT recalcular_estado_cliente($1)", [solicitud.cliente_id]);

  return { ok: true, pagoId: ins[0].id, solicitudId: cu.solicitud_id, comprobante: ins[0].comprobante };
}

/**
 * Marca como pagadas las cuotas pendientes que ya quedaron cubiertas por sus pagos. Pasa con abonos
 * parciales hechos antes de cambiar el cálculo de la mora: lo pagado alcanza para cerrarlas, pero
 * seguían pendientes y bloqueaban el cobro de las siguientes. Se llama con el préstamo bloqueado.
 */
async function cerrarCuotasCubiertas(q: Q, solicitudId: number, hoy: string): Promise<void> {
  const pendientes = await q<{ id: number; total: string; vencimiento: string }>(
    `SELECT id, total, to_char(vencimiento, 'YYYY-MM-DD') AS vencimiento
       FROM cuotas WHERE solicitud_id = $1 AND estado <> 'Pagada' ORDER BY numero`,
    [solicitudId],
  );
  for (const c of pendientes) {
    const prev = await q<{ fecha: string; monto: string }>(
      "SELECT to_char(fecha_pago, 'YYYY-MM-DD') AS fecha, monto FROM pagos WHERE cuota_id = $1 ORDER BY id",
      [c.id],
    );
    if (prev.length === 0) return; // sin pagos no puede estar cubierta, ni las que siguen
    const pagos: PagoCuota[] = prev.map((p) => ({ fecha: p.fecha, monto: Number(p.monto) }));
    if (!calcularDeuda(c.vencimiento, Number(c.total), pagos, hoy).pagada) return;
    const ultimo = pagos.reduce((a, p) => (p.fecha > a ? p.fecha : a), pagos[0].fecha);
    await q("UPDATE cuotas SET estado = 'Pagada', pagada_en = $2::date WHERE id = $1", [c.id, ultimo]);
  }
}

/** Pasa un préstamo moroso a vía judicial (solo administrador de la sucursal). */
export async function pasarAJudicialTx(
  q: Q,
  user: UsuarioLista & { id: number },
  solicitudId: number,
): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  if (user.rol !== "administrador" || user.agenciaId === null) {
    return { ok: false, mensaje: "Solo el administrador de la sucursal puede enviar un préstamo a vía judicial." };
  }
  const s = await q<{ agencia_id: number; judicial_en: Date | null; estado: string }>(
    "SELECT agencia_id, judicial_en, estado FROM solicitudes WHERE id = $1 FOR UPDATE",
    [solicitudId],
  );
  const r = s[0];
  if (!r || r.estado !== "Aprobada") return { ok: false, mensaje: "El préstamo no existe." };
  if (r.agencia_id !== user.agenciaId) return { ok: false, mensaje: "Solo puede gestionar préstamos de su sucursal." };
  if (r.judicial_en) return { ok: false, mensaje: "El préstamo ya está en vía judicial." };

  const mor = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM cuotas
      WHERE solicitud_id = $1 AND estado <> 'Pagada'
        AND vencimiento < (now() AT TIME ZONE 'America/Lima')::date`,
    [solicitudId],
  );
  if (mor[0].n === 0) return { ok: false, mensaje: "Solo se puede enviar a vía judicial un préstamo moroso." };

  await q("UPDATE solicitudes SET judicial_en = now(), judicial_por = $2 WHERE id = $1", [solicitudId, user.id]);
  return { ok: true };
}
export type Cancelacion =
  | { ok: true; solicitudId: number; pagoIds: number[]; repetido?: boolean }
  | { ok: false; mensaje: string; errores?: ErroresPago };

/** Un paso de la cancelación falló: se lanza para que withTransaction deshaga los pagos ya insertados. */
export class CancelacionFallida extends Error {}

/**
 * Paga en efectivo varias cuotas (o todo el préstamo): las `cantidad` cuotas pendientes más antiguas,
 * en orden, cada una por su deuda de hoy
 * (mora + saldo; las cuotas que aún no vencen, con su interés completo). Usa registrarPagoTx para cada
 * cuota, así valen las mismas reglas que en un cobro normal; si una falla, se lanza CancelacionFallida
 * y la transacción no deja ningún pago a medias.
 * - `totalVistoC`: lo que vio quien cobra. Si la deuda cambió (pasó la medianoche, otro cobro), no se cobra.
 * - `clave`: cada cuota usa `${clave}-${numero}`; un reenvío devuelve los pagos ya hechos.
 * - `cantidad`: cuántas cuotas pagar, de 1 a las pendientes; null = todas (cancelar el préstamo).
 */
export async function cancelarPrestamoTx(
  q: Q,
  user: UsuarioLista & { id: number },
  solicitudId: number,
  totalVistoC: number,
  clave: string,
  efectivoRecibidoC: number | null,
  cantidad: number | null = null,
): Promise<Cancelacion> {
  if (!Number.isInteger(solicitudId) || solicitudId <= 0) return { ok: false, mensaje: "Préstamo no válido." };

  const previos = await q<{ id: number }>(
    "SELECT id FROM pagos WHERE solicitud_id = $1 AND clave LIKE $2 ORDER BY id",
    [solicitudId, `${clave}-%`],
  );
  if (previos.length > 0) return { ok: true, solicitudId, pagoIds: previos.map((p) => p.id), repetido: true };

  const sol = await q<{ id: number; agencia_id: number; estado: string; judicial: boolean }>(
    "SELECT id, agencia_id, estado, judicial_en IS NOT NULL AS judicial FROM solicitudes WHERE id = $1 FOR UPDATE",
    [solicitudId],
  );
  if (!sol[0] || sol[0].estado !== "Aprobada") return { ok: false, mensaje: "El préstamo no existe o no está aprobado." };
  if (sol[0].judicial) return { ok: false, mensaje: MENSAJE_JUDICIAL };
  if (!puedeCobrar(user, sol[0].agencia_id)) {
    return { ok: false, mensaje: "Solo puede registrar pagos de préstamos de su sucursal." };
  }

  const hoy = (
    await q<{ hoy: string }>("SELECT to_char((now() AT TIME ZONE 'America/Lima')::date, 'YYYY-MM-DD') AS hoy")
  )[0].hoy;
  await cerrarCuotasCubiertas(q, solicitudId, hoy);

  // Deuda de hoy de cada cuota pendiente, con el mismo cálculo que usa registrarPagoTx.
  const cuotas = await q<{ id: number; numero: number; total: string; vencimiento: string }>(
    `SELECT id, numero, total, to_char(vencimiento, 'YYYY-MM-DD') AS vencimiento
       FROM cuotas WHERE solicitud_id = $1 AND estado <> 'Pagada' ORDER BY numero`,
    [solicitudId],
  );
  if (cuotas.length === 0) return { ok: false, mensaje: "Este préstamo ya está pagado." };
  const conPagos = [];
  for (const cu of cuotas) {
    const prev = await q<{ fecha: string; monto: string }>(
      "SELECT to_char(fecha_pago, 'YYYY-MM-DD') AS fecha, monto FROM pagos WHERE cuota_id = $1 ORDER BY id",
      [cu.id],
    );
    conPagos.push({ ...cu, total: Number(cu.total), pagos: prev.map((p) => ({ fecha: p.fecha, monto: Number(p.monto) })) });
  }
  const completo = planCancelacion(conPagos, hoy);
  const eleccion = elegirCuotas(completo, cantidad ?? completo.length);
  if (!eleccion.ok) {
    return {
      ok: false,
      mensaje: completo.length === 0 ? eleccion.mensaje : `${eleccion.mensaje} Recargue la página si cambió la deuda.`,
    };
  }
  const plan = eleccion.cuotas;
  const totalC = plan.reduce((a, c) => a + c.deudaC, 0);
  // Cada cuota lleva su IGV (18 %), igual que en un cobro normal.
  const igvTotalC = plan.reduce((a, c) => a + igvDe(c.deudaC), 0);
  if (totalC !== totalVistoC) {
    return {
      ok: false,
      mensaje: `La deuda cambió: hoy el total es S/ ${soles2(totalC)}. Recargue la página y confirme de nuevo.`,
    };
  }
  if (efectivoRecibidoC !== null && efectivoRecibidoC < totalC + igvTotalC) {
    const error = "El efectivo recibido no puede ser menor al total a pagar (con IGV).";
    return { ok: false, mensaje: error, errores: { montoRecibido: error } };
  }

  const pagoIds: number[] = [];
  for (const c of plan) {
    const r = await registrarPagoTx(
      q,
      user,
      c.id,
      { monto: soles2(c.deudaC), medio: "efectivo", referencia: "" },
      `${clave}-${c.numero}`,
    );
    if (!r.ok) throw new CancelacionFallida(`Cuota ${c.numero}: ${r.mensaje}`);
    pagoIds.push(r.pagoId);
  }
  return { ok: true, solicitudId, pagoIds };
}
