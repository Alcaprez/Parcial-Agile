// Yapes avisados por NotiPagos: se guardan todos y se aplican sin adivinar.
// - Monto exacto de un cobro pendiente: se registra ese cobro.
// - Monto distinto y UN solo cobro de Yape pendiente en todo el negocio: es de ese cobro. Si es menos,
//   queda como pago parcial; si es más, se registra la deuda y el resto queda "por devolver".
// - Cualquier duda (ningún cobro o varios): queda SIN_ASIGNAR para que el administrador decida.
import crypto from "node:crypto";
import type { QueryResultRow } from "pg";
import type { UsuarioLista } from "./consulta";
import { bloquearCaja, cajaCerrada, hoyLima, totalEfectivo } from "./caja";
import { puedeDevolver, validarDevolucion, type ErroresDevolucion } from "./devolucion";
import { calcularDeuda } from "./mora";
import { repartirYape } from "./notipagos";
import { registrarPagoTx } from "./pagos";
import { puedeCobrar } from "./prestamos";

const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;

type Q = <R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) => Promise<R[]>;
type UsuarioTx = UsuarioLista & { id: number };

export type AvisoYape = {
  montoCentimos: number;
  referencia: string;
  remitente: string | null;
  /** Hora del Yape según la notificación (ISO 8601) o null. */
  fechaPago: string | null;
};

export type ResultadoAviso =
  | { conciliado: true; pagoId: number; comprobante: string; nuevo: boolean; excesoCentimos: number }
  | { conciliado: false; motivo: string };

const soles2 = (c: number) => (c / 100).toFixed(2);

/** Deuda de la cuota hoy (hora de Lima) en céntimos; null si no existe o ya está pagada. */
async function deudaCuotaTx(q: Q, cuotaId: number): Promise<number | null> {
  const cu = await q<{ total: string; vencimiento: string; estado: string }>(
    "SELECT total, to_char(vencimiento, 'YYYY-MM-DD') AS vencimiento, estado FROM cuotas WHERE id = $1",
    [cuotaId],
  );
  if (!cu[0] || cu[0].estado === "Pagada") return null;
  const hoy = (
    await q<{ hoy: string }>("SELECT to_char((now() AT TIME ZONE 'America/Lima')::date, 'YYYY-MM-DD') AS hoy")
  )[0].hoy;
  const prev = await q<{ fecha: string; monto: string }>(
    "SELECT to_char(fecha_pago, 'YYYY-MM-DD') AS fecha, monto FROM pagos WHERE cuota_id = $1 ORDER BY id",
    [cuotaId],
  );
  const d = calcularDeuda(
    cu[0].vencimiento,
    Number(cu[0].total),
    prev.map((p) => ({ fecha: p.fecha, monto: Number(p.monto) })),
    hoy,
  );
  return d.pagada ? null : Math.round(d.deuda * 100);
}

async function dejarSinAsignar(q: Q, avisoId: number, motivo: string): Promise<ResultadoAviso> {
  await q("UPDATE avisos_yape SET motivo = $1 WHERE id = $2", [motivo, avisoId]);
  return { conciliado: false, motivo };
}

type Intencion = { id: number; cuota_id: number; creado_por: number; clave_idempotencia: string; monto: string };

/** Procesa un Yape avisado por NotiPagos (firma ya verificada). Ningún aviso se pierde. */
export async function procesarAvisoYapeTx(q: Q, aviso: AvisoYape): Promise<ResultadoAviso> {
  // El mismo aviso puede llegar más de una vez (reintentos): se procesa una sola vez.
  await q("SELECT pg_advisory_xact_lock(hashtext($1))", [`aviso:yape:${aviso.referencia}`]);
  const ya = await q(
    `SELECT 1 FROM avisos_yape WHERE referencia = $1
     UNION ALL SELECT 1 FROM pagos WHERE medio = 'yape' AND referencia = $1
     UNION ALL SELECT 1 FROM intenciones_pago WHERE medio = 'yape' AND referencia_recibida = $1
     LIMIT 1`,
    [aviso.referencia],
  );
  if (ya.length > 0) return { conciliado: false, motivo: "Aviso ya procesado" };

  const montoDecimal = soles2(aviso.montoCentimos);
  const avisoId = (
    await q<{ id: number }>(
      `INSERT INTO avisos_yape (referencia, monto, remitente, fecha_pago)
       VALUES ($1, $2::numeric(12,2), $3, $4::timestamptz) RETURNING id`,
      [aviso.referencia, montoDecimal, aviso.remitente, aviso.fechaPago],
    )
  )[0].id;

  // Solo cuentan cobros creados antes del Yape (con 2 minutos de margen por el reloj del celular).
  const filtro = `estado = 'PENDIENTE' AND medio = 'yape' AND expira_en > now()
                  AND ($1::timestamptz IS NULL OR creado_en <= $1::timestamptz + interval '2 minutes')`;
  const columnas = "id, cuota_id, creado_por, clave_idempotencia, monto";

  let intencion = (
    await q<Intencion>(
      `SELECT ${columnas} FROM intenciones_pago
        WHERE ${filtro} AND monto = $2::numeric(12,2)
        ORDER BY creado_en DESC LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [aviso.fechaPago, montoDecimal],
    )
  )[0];

  if (!intencion) {
    // Monto distinto: solo se aplica si no hay ninguna duda de a qué cobro pertenece.
    const pendientes = await q<Intencion>(
      `SELECT ${columnas} FROM intenciones_pago WHERE ${filtro} ORDER BY creado_en DESC LIMIT 2 FOR UPDATE`,
      [aviso.fechaPago],
    );
    if (pendientes.length === 0) return dejarSinAsignar(q, avisoId, "No había ningún cobro de Yape pendiente.");
    if (pendientes.length > 1) {
      return dejarSinAsignar(q, avisoId, "Llegó un monto distinto y había varios cobros de Yape pendientes.");
    }
    intencion = pendientes[0];
  }

  const usuarios = await q<{ id: number; rol: UsuarioTx["rol"]; agencia_id: number | null }>(
    "SELECT id, rol, agencia_id FROM usuarios WHERE id = $1 AND activo = true",
    [intencion.creado_por],
  );
  if (!usuarios[0]) return dejarSinAsignar(q, avisoId, "El usuario que generó el cobro está inactivo.");
  const usuario: UsuarioTx = { id: usuarios[0].id, rol: usuarios[0].rol, agenciaId: usuarios[0].agencia_id };

  const deudaC = await deudaCuotaTx(q, intencion.cuota_id);
  if (deudaC === null) return dejarSinAsignar(q, avisoId, "La cuota del cobro ya estaba pagada.");
  const { aplicarC, excesoC } = repartirYape(aviso.montoCentimos, deudaC);

  const registro = await registrarPagoTx(
    q,
    usuario,
    intencion.cuota_id,
    { monto: soles2(aplicarC), medio: "yape", referencia: aviso.referencia },
    intencion.clave_idempotencia,
  );
  if (!registro.ok) return dejarSinAsignar(q, avisoId, registro.mensaje);

  await q(
    "UPDATE intenciones_pago SET estado = 'PAGADA', pago_id = $1, referencia_recibida = $2 WHERE id = $3",
    [registro.pagoId, aviso.referencia, intencion.id],
  );
  const cobradoC = Math.round(Number(intencion.monto) * 100);
  await q(
    `UPDATE avisos_yape
        SET estado = 'APLICADO', pago_id = $1, exceso = $2::numeric(12,2), resuelto_en = now(), motivo = $3
      WHERE id = $4`,
    [
      registro.pagoId,
      soles2(excesoC),
      aviso.montoCentimos === cobradoC ? null : `Se cobraba S/ ${soles2(cobradoC)} y llegó S/ ${montoDecimal}.`,
      avisoId,
    ],
  );
  return {
    conciliado: true,
    pagoId: registro.pagoId,
    comprobante: registro.comprobante,
    nuevo: !registro.repetido,
    excesoCentimos: excesoC,
  };
}

export type ResultadoGestion = { ok: true; pagoId?: number; solicitudId?: number } | { ok: false; mensaje: string };
export type ResultadoDevolucion = { ok: true } | { ok: false; mensaje: string; errores?: ErroresDevolucion };

/** El administrador aplica un Yape sin asignar a la cuota pendiente más antigua de un préstamo. */
export async function aplicarAvisoTx(
  q: Q,
  user: UsuarioTx,
  avisoId: number,
  codigoPrestamo: string,
): Promise<ResultadoGestion> {
  if (user.rol !== "administrador") return { ok: false, mensaje: "Solo el administrador aplica Yapes sin asignar." };
  const aviso = (
    await q<{ estado: string; monto: string; referencia: string }>(
      "SELECT estado, monto, referencia FROM avisos_yape WHERE id = $1 FOR UPDATE",
      [avisoId],
    )
  )[0];
  if (!aviso) return { ok: false, mensaje: "El Yape no existe." };
  if (aviso.estado !== "SIN_ASIGNAR") return { ok: false, mensaje: "Este Yape ya fue resuelto." };

  const codigo = codigoPrestamo.trim().toUpperCase();
  const sol = (
    await q<{ id: number; agencia_id: number }>(
      "SELECT id, agencia_id FROM solicitudes WHERE upper(codigo) = $1 AND estado = 'Aprobada'",
      [codigo],
    )
  )[0];
  if (!sol) return { ok: false, mensaje: `No hay un préstamo aprobado con el código ${codigo || "indicado"}.` };
  if (!puedeCobrar(user, sol.agencia_id)) return { ok: false, mensaje: "Solo puede aplicar Yapes a préstamos de su sucursal." };

  const cuota = (
    await q<{ id: number }>(
      "SELECT id FROM cuotas WHERE solicitud_id = $1 AND estado <> 'Pagada' ORDER BY numero LIMIT 1",
      [sol.id],
    )
  )[0];
  const deudaC = cuota ? await deudaCuotaTx(q, cuota.id) : null;
  if (!cuota || deudaC === null) return { ok: false, mensaje: "Ese préstamo no tiene cuotas pendientes." };

  const { aplicarC, excesoC } = repartirYape(Math.round(Number(aviso.monto) * 100), deudaC);
  const registro = await registrarPagoTx(
    q,
    user,
    cuota.id,
    { monto: soles2(aplicarC), medio: "yape", referencia: aviso.referencia },
    crypto.randomUUID(),
  );
  if (!registro.ok) return { ok: false, mensaje: registro.mensaje };

  // Si el agente seguía esperando ese Yape en pantalla, su cobro queda pagado y salta al comprobante.
  await q(
    `UPDATE intenciones_pago SET estado = 'PAGADA', pago_id = $1, referencia_recibida = $2
      WHERE cuota_id = $3 AND medio = 'yape' AND estado = 'PENDIENTE'`,
    [registro.pagoId, aviso.referencia, cuota.id],
  );
  await q(
    `UPDATE avisos_yape SET estado = 'APLICADO', pago_id = $1, exceso = $2::numeric(12,2),
            resuelto_por = $3, resuelto_en = now()
      WHERE id = $4`,
    [registro.pagoId, soles2(excesoC), user.id, avisoId],
  );
  return { ok: true, pagoId: registro.pagoId, solicitudId: registro.solicitudId };
}

/** El Yape no era pago de un préstamo (por ejemplo, un Yape personal). Queda registrado con el motivo. */
export async function descartarAvisoTx(q: Q, user: UsuarioTx, avisoId: number, motivo: string): Promise<ResultadoGestion> {
  if (user.rol !== "administrador" && user.rol !== "dueno") {
    return { ok: false, mensaje: "Solo el administrador o el dueño pueden descartar un Yape." };
  }
  const texto = motivo.trim();
  if (texto.length < 5) return { ok: false, mensaje: "Escriba el motivo (al menos 5 caracteres)." };
  const filas = await q(
    `UPDATE avisos_yape SET estado = 'DESCARTADO', motivo = $1, resuelto_por = $2, resuelto_en = now()
      WHERE id = $3 AND estado = 'SIN_ASIGNAR' RETURNING id`,
    [texto.slice(0, 300), user.id, avisoId],
  );
  return filas.length > 0 ? { ok: true } : { ok: false, mensaje: "Este Yape ya fue resuelto." };
}

/** Se devolvió al cliente lo que yapeó de más. Lo marca el administrador de la sucursal o el dueño. */
/**
 * Registra cómo se devolvió el exceso de un Yape: medio, número de operación y nota.
 * En efectivo el dinero sale de la caja de quien lo registra ese día, por eso exige que esa caja siga abierta.
 */
export async function marcarExcesoDevueltoTx(
  q: Q,
  user: UsuarioTx,
  avisoId: number,
  medio: string,
  referencia: string,
  nota: string,
): Promise<ResultadoDevolucion> {
  const v = validarDevolucion(medio, referencia, nota);
  if (!v.ok) return { ok: false, mensaje: "Revise los datos de la devolución.", errores: v.errores };
  const d = v.datos;

  const fila = (
    await q<{ agencia_id: number; exceso: string; devuelto_en: Date | null }>(
      `SELECT p.agencia_id, ay.exceso, ay.devuelto_en
         FROM avisos_yape ay JOIN pagos p ON p.id = ay.pago_id
        WHERE ay.id = $1 FOR UPDATE OF ay`,
      [avisoId],
    )
  )[0];
  if (!fila || Number(fila.exceso) <= 0) return { ok: false, mensaje: "Ese Yape no tiene exceso por devolver." };
  const sinPermiso = puedeDevolver(user, fila.agencia_id, d.medio);
  if (sinPermiso) return { ok: false, mensaje: sinPermiso };
  if (fila.devuelto_en) return { ok: false, mensaje: "El exceso ya figura como devuelto." };

  const hoy = await hoyLima(q);
  if (d.medio === "efectivo") {
    // Mismo candado que el cierre: o se registra la salida antes de cerrar, o se ve la caja ya cerrada.
    await bloquearCaja(q, user.id, hoy);
    if (await cajaCerrada(q, user.id, hoy)) {
      return { ok: false, mensaje: "Su caja de hoy ya está cerrada; registre la devolución en efectivo mañana o por Yape/transferencia." };
    }
    // El dinero sale de lo cobrado hoy en esta caja: no puede salir más de lo que entró.
    const { totalC } = await totalEfectivo(q, user.id, hoy);
    const excesoC = Math.round(Number(fila.exceso) * 100);
    if (excesoC > totalC) {
      return {
        ok: false,
        mensaje: `En su caja de hoy hay ${soles(totalC)} cobrados en efectivo y el exceso es ${soles(excesoC)}. Devuélvalo por Yape o transferencia.`,
      };
    }
  } else {
    await q("SELECT pg_advisory_xact_lock(hashtext($1))", [`devolucion:${d.medio}:${d.referencia}`]);
    const repetida = await q(
      "SELECT 1 FROM avisos_yape WHERE devuelto_medio = $1 AND devuelto_referencia = $2 LIMIT 1",
      [d.medio, d.referencia],
    );
    if (repetida.length > 0) {
      return {
        ok: false,
        mensaje: "Revise los datos de la devolución.",
        errores: { referencia: "Ese número de operación ya se usó en otra devolución." },
      };
    }
  }

  await q(
    `UPDATE avisos_yape
        SET devuelto_por = $1, devuelto_en = now(), devuelto_fecha = $2::date,
            devuelto_medio = $3, devuelto_referencia = $4, devuelto_nota = $5
      WHERE id = $6`,
    [user.id, hoy, d.medio, d.referencia, d.nota, avisoId],
  );
  return { ok: true };
}
