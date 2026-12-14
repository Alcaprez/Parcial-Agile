// Transferencias por constancia: el cliente reenvía su constancia, queda "por verificar" y el
// administrador la compara con su banco. Al aprobarla se registra el pago (comprobante y correo).
import crypto from "node:crypto";
import type { QueryResultRow } from "pg";
import type { UsuarioLista } from "./consulta";
import type { Constancia } from "./constancias";
import { registrarPagoTx } from "./pagos";
import { puedeCobrar } from "./prestamos";
import { deudaCuotaTx } from "./yapes";
import { conIgvCentimos, repartirConIgv } from "./igv";

type Q = <R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) => Promise<R[]>;
type UsuarioTx = UsuarioLista & { id: number };

export type ResultadoConstancia = { ok: true; pagoId?: number; solicitudId?: number } | { ok: false; mensaje: string };

const soles2 = (c: number) => (c / 100).toFixed(2);

/**
 * Guarda una constancia recibida por correo. Si hay un único cobro por transferencia pendiente
 * por ese monto (de los últimos 2 días), la vincula para que el administrador ya vea a qué préstamo va.
 */
export async function registrarConstanciaTx(
  q: Q,
  c: Constancia,
): Promise<{ registrada: true; id: number; vinculada: boolean } | { registrada: false; motivo: string }> {
  await q("SELECT pg_advisory_xact_lock(hashtext($1))", [`constancia:${c.referencia}`]);
  const repetida = await q(
    `SELECT 1 FROM constancias_transferencia WHERE referencia = $1
     UNION ALL SELECT 1 FROM pagos WHERE medio = 'transferencia' AND referencia = $1 LIMIT 1`,
    [c.referencia],
  );
  if (repetida.length > 0) return { registrada: false, motivo: "Constancia ya recibida" };

  const candidatas = await q<{ id: number }>(
    `SELECT id FROM intenciones_pago
      WHERE medio = 'transferencia' AND estado = 'PENDIENTE' AND monto + igv = $1::numeric(12,2)
        AND creado_en > now() - interval '2 days'
      LIMIT 2`,
    [soles2(c.montoCentimos)],
  );
  const intencionId = candidatas.length === 1 ? candidatas[0].id : null;
  const fila = await q<{ id: number }>(
    `INSERT INTO constancias_transferencia (referencia, monto, banco, fecha_texto, reenviada_por, intencion_id)
     VALUES ($1, $2::numeric(12,2), $3, $4, $5, $6) RETURNING id`,
    [c.referencia, soles2(c.montoCentimos), c.banco, c.fechaTexto, c.reenviadaPor, intencionId],
  );
  return { registrada: true, id: fila[0].id, vinculada: intencionId !== null };
}

/** El administrador vio el abono en su banco: registra el pago en la cuota pendiente más antigua del préstamo. */
export async function aprobarConstanciaTx(
  q: Q,
  user: UsuarioTx,
  constanciaId: number,
  codigoPrestamo: string,
): Promise<ResultadoConstancia> {
  if (user.rol !== "administrador") return { ok: false, mensaje: "Solo el administrador aprueba transferencias." };
  const c = (
    await q<{ estado: string; monto: string; referencia: string }>(
      "SELECT estado, monto, referencia FROM constancias_transferencia WHERE id = $1 FOR UPDATE",
      [constanciaId],
    )
  )[0];
  if (!c) return { ok: false, mensaje: "La constancia no existe." };
  if (c.estado !== "POR_VERIFICAR") return { ok: false, mensaje: "Esta constancia ya fue resuelta." };

  const codigo = codigoPrestamo.trim().toUpperCase();
  const sol = (
    await q<{ id: number; agencia_id: number }>(
      "SELECT id, agencia_id FROM solicitudes WHERE upper(codigo) = $1 AND estado = 'Aprobada'",
      [codigo],
    )
  )[0];
  if (!sol) return { ok: false, mensaje: `No hay un préstamo aprobado con el código ${codigo || "indicado"}.` };
  if (!puedeCobrar(user, sol.agencia_id)) return { ok: false, mensaje: "Solo puede aprobar transferencias de su sucursal." };

  const cuota = (
    await q<{ id: number }>(
      "SELECT id FROM cuotas WHERE solicitud_id = $1 AND estado <> 'Pagada' ORDER BY numero LIMIT 1",
      [sol.id],
    )
  )[0];
  const deudaC = cuota ? await deudaCuotaTx(q, cuota.id) : null;
  if (!cuota || deudaC === null) return { ok: false, mensaje: "Ese préstamo no tiene cuotas pendientes." };
  // La transferencia trae lo que pagó el cliente: deuda + IGV (18 %) como máximo.
  const montoC = Math.round(Number(c.monto) * 100);
  const { aplicarC, igvC, excesoC } = repartirConIgv(montoC, deudaC);
  if (excesoC > 0) {
    return {
      ok: false,
      mensaje: `La transferencia (S/ ${soles2(montoC)}) supera la deuda de la cuota con IGV (S/ ${soles2(conIgvCentimos(deudaC).total)}). Rechácela y registre el pago a mano.`,
    };
  }
  if (aplicarC <= 0) return { ok: false, mensaje: "La transferencia no alcanza para aplicar un pago con IGV." };

  const registro = await registrarPagoTx(
    q,
    user,
    cuota.id,
    { monto: soles2(aplicarC), medio: "transferencia", referencia: c.referencia },
    crypto.randomUUID(),
    null,
    igvC,
  );
  if (!registro.ok) return { ok: false, mensaje: registro.mensaje };

  // El cobro por transferencia que esperaba el cajero queda pagado y su pantalla salta al comprobante.
  await q(
    `UPDATE intenciones_pago SET estado = 'PAGADA', pago_id = $1, referencia_recibida = $2
      WHERE cuota_id = $3 AND medio = 'transferencia' AND estado = 'PENDIENTE'`,
    [registro.pagoId, c.referencia, cuota.id],
  );
  await q(
    `UPDATE constancias_transferencia SET estado = 'APROBADA', pago_id = $1, resuelta_por = $2, resuelta_en = now()
      WHERE id = $3`,
    [registro.pagoId, user.id, constanciaId],
  );
  return { ok: true, pagoId: registro.pagoId, solicitudId: registro.solicitudId };
}

/** No figura en el banco, o no es de un préstamo: queda rechazada con el motivo. */
export async function rechazarConstanciaTx(
  q: Q,
  user: UsuarioTx,
  constanciaId: number,
  motivo: string,
): Promise<ResultadoConstancia> {
  if (user.rol !== "administrador" && user.rol !== "dueno") {
    return { ok: false, mensaje: "Solo el administrador o el dueño pueden rechazar una constancia." };
  }
  const t = motivo.trim();
  if (t.length < 5) return { ok: false, mensaje: "Escriba el motivo (al menos 5 caracteres)." };
  const filas = await q(
    `UPDATE constancias_transferencia SET estado = 'RECHAZADA', motivo = $1, resuelta_por = $2, resuelta_en = now()
      WHERE id = $3 AND estado = 'POR_VERIFICAR' RETURNING id`,
    [t.slice(0, 300), user.id, constanciaId],
  );
  return filas.length > 0 ? { ok: true } : { ok: false, mensaje: "Esta constancia ya fue resuelta." };
}
