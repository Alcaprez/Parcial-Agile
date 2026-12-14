// Yapes avisados por NotiPagos: se guardan todos y se aplican sin adivinar.
// - Monto exacto de un cobro pendiente: se registra ese cobro.
// - Monto distinto y UN solo cobro de Yape pendiente en todo el negocio: es de ese cobro. Si es menos,
//   queda como pago parcial; si es más, se registra la deuda y el resto queda "por devolver".
// - Cualquier duda (ningún cobro o varios): queda SIN_ASIGNAR para que el administrador decida.
import crypto from "node:crypto";
import type { QueryResultRow } from "pg";
import type { UsuarioLista } from "./consulta";
import { bloquearCaja, cajaCerrada, hoyLima, totalEfectivo } from "./caja";
import {
  ETIQUETA_ESTADO,
  estadoDevolucion,
  puedeAprobar,
  puedeDevolver,
  validarRechazo,
  validarRegistro,
  validarSolicitud,
  type ErroresDevolucion,
  type MedioDevolucion,
} from "./devolucion";
import { calcularDeuda } from "./mora";
import { repartirConIgv } from "./igv";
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
export async function deudaCuotaTx(q: Q, cuotaId: number): Promise<number | null> {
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

type Intencion = {
  id: number;
  cuota_id: number;
  creado_por: number;
  clave_idempotencia: string;
  monto: string;
  igv: string;
};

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
  const columnas = "id, cuota_id, creado_por, clave_idempotencia, monto, igv";

  let intencion = (
    await q<Intencion>(
      `SELECT ${columnas} FROM intenciones_pago
        WHERE ${filtro} AND monto + igv = $2::numeric(12,2)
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
  // Lo que llegó cubre la deuda más su IGV (18 %); lo que sobra se devuelve.
  const { aplicarC, igvC, excesoC } = repartirConIgv(aviso.montoCentimos, deudaC);
  if (aplicarC <= 0) return dejarSinAsignar(q, avisoId, "El Yape no alcanza para aplicar un pago con IGV.");

  const registro = await registrarPagoTx(
    q,
    usuario,
    intencion.cuota_id,
    { monto: soles2(aplicarC), medio: "yape", referencia: aviso.referencia },
    intencion.clave_idempotencia,
    null,
    igvC,
  );
  if (!registro.ok) return dejarSinAsignar(q, avisoId, registro.mensaje);

  await q(
    "UPDATE intenciones_pago SET estado = 'PAGADA', pago_id = $1, referencia_recibida = $2 WHERE id = $3",
    [registro.pagoId, aviso.referencia, intencion.id],
  );
  const cobradoC = Math.round(Number(intencion.monto) * 100) + Math.round(Number(intencion.igv) * 100);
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

  const { aplicarC, igvC, excesoC } = repartirConIgv(Math.round(Number(aviso.monto) * 100), deudaC);
  if (aplicarC <= 0) return { ok: false, mensaje: "El Yape no alcanza para aplicar un pago con IGV." };
  const registro = await registrarPagoTx(
    q,
    user,
    cuota.id,
    { monto: soles2(aplicarC), medio: "yape", referencia: aviso.referencia },
    crypto.randomUUID(),
    null,
    igvC,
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
type FilaDevolucion = {
  agencia_id: number;
  cobrador_id: number;
  exceso: string;
  solicitado_por: number | null;
  solicitado_en: Date | null;
  solicitado_medio: MedioDevolucion | null;
  aprobado_en: Date | null;
  devuelto_en: Date | null;
};

/** Bloquea el aviso y trae lo necesario para decidir la devolución; el cobrador es quien registró el pago. */
async function filaDevolucion(q: Q, avisoId: number): Promise<FilaDevolucion | undefined> {
  return (
    await q<FilaDevolucion>(
      `SELECT p.agencia_id, p.registrado_por AS cobrador_id, ay.exceso, ay.solicitado_por, ay.solicitado_en,
              ay.solicitado_medio, ay.aprobado_en, ay.devuelto_en
         FROM avisos_yape ay JOIN pagos p ON p.id = ay.pago_id
        WHERE ay.id = $1 FOR UPDATE OF ay`,
      [avisoId],
    )
  )[0];
}

/** Paso 1: el cajero que hizo el cobro pide devolver el exceso y dice por qué medio. */
export async function solicitarDevolucionTx(
  q: Q,
  user: UsuarioTx,
  avisoId: number,
  medio: string,
  nota: string,
): Promise<ResultadoDevolucion> {
  const v = validarSolicitud(medio, nota);
  if (!v.ok) return { ok: false, mensaje: "Revise los datos de la devolución.", errores: v.errores };
  const fila = await filaDevolucion(q, avisoId);
  if (!fila || Number(fila.exceso) <= 0) return { ok: false, mensaje: "Ese Yape no tiene exceso por devolver." };
  const sinPermiso = puedeDevolver(user, fila.cobrador_id);
  if (sinPermiso) return { ok: false, mensaje: sinPermiso };
  const estado = estadoDevolucion(fila);
  if (estado !== "PENDIENTE") return { ok: false, mensaje: `La devolución ya está en estado «${ETIQUETA_ESTADO[estado]}».` };

  await q(
    `UPDATE avisos_yape SET solicitado_por = $1, solicitado_en = now(), solicitado_medio = $2, solicitado_nota = $3
      WHERE id = $4`,
    [user.id, v.medio, v.nota, avisoId],
  );
  return { ok: true };
}

/**
 * El cajero retira su solicitud (esperando aprobación o ya aprobada, mientras no haya devuelto nada)
 * para pedirla por otro medio; la nueva solicitud necesita otra aprobación.
 */
export async function cancelarSolicitudTx(q: Q, user: UsuarioTx, avisoId: number): Promise<ResultadoDevolucion> {
  const fila = await filaDevolucion(q, avisoId);
  if (!fila || Number(fila.exceso) <= 0) return { ok: false, mensaje: "Ese Yape no tiene exceso por devolver." };
  const sinPermiso = puedeDevolver(user, fila.cobrador_id);
  if (sinPermiso) return { ok: false, mensaje: sinPermiso };
  const estado = estadoDevolucion(fila);
  if (estado !== "SOLICITADA" && estado !== "APROBADA") {
    return { ok: false, mensaje: `No hay una solicitud que cambiar: está «${ETIQUETA_ESTADO[estado]}».` };
  }
  await q(
    `UPDATE avisos_yape
        SET solicitado_por = NULL, solicitado_en = NULL, solicitado_medio = NULL, solicitado_nota = NULL,
            aprobado_por = NULL, aprobado_en = NULL
      WHERE id = $1`,
    [avisoId],
  );
  return { ok: true };
}

/** Paso 2: el administrador de la sucursal o el dueño aprueba; si rechaza, vuelve a quedar por solicitar. */
export async function decidirDevolucionTx(
  q: Q,
  user: UsuarioTx,
  avisoId: number,
  aprobar: boolean,
  motivo: string,
): Promise<ResultadoDevolucion> {
  const fila = await filaDevolucion(q, avisoId);
  if (!fila || !fila.solicitado_por || estadoDevolucion(fila) !== "SOLICITADA") {
    return { ok: false, mensaje: "Esa devolución no está esperando aprobación." };
  }
  const sinPermiso = puedeAprobar(user, { solicitado_por: fila.solicitado_por, agencia_id: fila.agencia_id });
  if (sinPermiso) return { ok: false, mensaje: sinPermiso };

  if (aprobar) {
    await q("UPDATE avisos_yape SET aprobado_por = $1, aprobado_en = now() WHERE id = $2", [user.id, avisoId]);
    return { ok: true };
  }
  const error = validarRechazo(motivo);
  if (error) return { ok: false, mensaje: error, errores: { motivo: error } };
  await q(
    `UPDATE avisos_yape
        SET rechazo_motivo = $1, rechazado_por = $2, rechazado_en = now(),
            solicitado_por = NULL, solicitado_en = NULL, solicitado_medio = NULL, solicitado_nota = NULL
      WHERE id = $3`,
    [motivo.trim().slice(0, 300), user.id, avisoId],
  );
  return { ok: true };
}

/**
 * Paso 3: con la aprobación, el mismo cajero devuelve el dinero por el medio aprobado y lo registra.
 * En efectivo sale de su caja de hoy: exige que siga abierta y que alcance lo cobrado en efectivo.
 */
export async function registrarDevolucionTx(
  q: Q,
  user: UsuarioTx,
  avisoId: number,
  referencia: string,
): Promise<ResultadoDevolucion> {
  const fila = await filaDevolucion(q, avisoId);
  if (!fila || Number(fila.exceso) <= 0) return { ok: false, mensaje: "Ese Yape no tiene exceso por devolver." };
  const sinPermiso = puedeDevolver(user, fila.cobrador_id);
  if (sinPermiso) return { ok: false, mensaje: sinPermiso };
  const estado = estadoDevolucion(fila);
  if (estado !== "APROBADA" || !fila.solicitado_medio) {
    return { ok: false, mensaje: `No se puede registrar: la devolución está «${ETIQUETA_ESTADO[estado]}».` };
  }
  const medio = fila.solicitado_medio;
  const v = validarRegistro(medio, referencia);
  if (!v.ok) return { ok: false, mensaje: "Revise los datos de la devolución.", errores: v.errores };

  const hoy = await hoyLima(q);
  if (medio === "efectivo") {
    // Mismo candado que el cierre: o se registra la salida antes de cerrar, o se ve la caja ya cerrada.
    await bloquearCaja(q, user.id, hoy);
    if (await cajaCerrada(q, user.id, hoy)) {
      return { ok: false, mensaje: "Su caja de hoy ya está cerrada; registre la devolución en efectivo mañana." };
    }
    // El dinero sale de lo cobrado hoy en esta caja: no puede salir más de lo que entró.
    const { totalC } = await totalEfectivo(q, user.id, hoy);
    const excesoC = Math.round(Number(fila.exceso) * 100);
    if (excesoC > totalC) {
      return {
        ok: false,
        mensaje: `En su caja de hoy hay ${soles(totalC)} cobrados en efectivo y el exceso es ${soles(excesoC)}. Use «Cambiar medio» para pedirla por Yape o transferencia.`,
      };
    }
  } else {
    await q("SELECT pg_advisory_xact_lock(hashtext($1))", [`devolucion:${medio}:${v.referencia}`]);
    const repetida = await q(
      "SELECT 1 FROM avisos_yape WHERE devuelto_medio = $1 AND devuelto_referencia = $2 LIMIT 1",
      [medio, v.referencia],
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
            devuelto_medio = $3, devuelto_referencia = $4
      WHERE id = $5`,
    [user.id, hoy, medio, v.referencia, avisoId],
  );
  return { ok: true };
}
