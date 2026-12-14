import type { QueryResultRow } from "pg";
import type { UsuarioLista } from "./consulta";

type Q = <R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) => Promise<R[]>;

/**
 * Cierre de caja diario (arqueo).
 * Cada persona que cobra en efectivo cuenta al final del día el dinero de sus cobros y lo registra.
 * El sistema lo compara con lo que debería tener: la suma de sus pagos en efectivo de ese día
 * (el vuelto ya se devolvió, así que cuenta el monto pagado con su IGV, no el recibido), menos los excesos de Yape
 * que devolvió en efectivo ese día. El fondo de sencillo
 * con el que abre la caja no entra en la cuenta. Si no cuadra, queda un faltante o sobrante que
 * revisa otra persona: el administrador de la sucursal, o el dueño si quien cerró es el administrador.
 */

/** Monto contado en soles: 0 o más, hasta 2 decimales (acepta coma). Devuelve céntimos o null. */
export function parseContadoCentimos(s: string): number | null {
  const t = s.trim().replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export type EvaluacionCierre =
  | { ok: true; contadoC: number; diferenciaC: number }
  | { ok: false; errores: { contado?: string; observacion?: string } };

/** Valida lo que escribe quien cierra. Con diferencia, la explicación es obligatoria. */
export function evaluarCierre(esperadoC: number, contado: string, observacion: string): EvaluacionCierre {
  if (!contado.trim()) return { ok: false, errores: { contado: "Escriba cuánto efectivo contó." } };
  const contadoC = parseContadoCentimos(contado);
  if (contadoC === null) {
    return { ok: false, errores: { contado: "Ingrese un monto válido en soles (máximo 2 decimales)." } };
  }
  const diferenciaC = contadoC - esperadoC;
  if (diferenciaC !== 0 && observacion.trim().length < 5) {
    return {
      ok: false,
      errores: { observacion: "Hay diferencia con lo esperado: explique el motivo (mínimo 5 caracteres)." },
    };
  }
  return { ok: true, contadoC, diferenciaC };
}

/** "Cuadra", "Faltante" o "Sobrante" según la diferencia (contado − esperado). */
export function etiquetaDiferencia(diferencia: number): "Cuadra" | "Faltante" | "Sobrante" {
  const c = Math.round(diferencia * 100);
  return c === 0 ? "Cuadra" : c < 0 ? "Faltante" : "Sobrante";
}

/** Quién puede revisar un cierre: el administrador de esa sucursal (no el suyo) o el dueño. */
export function puedeRevisar(
  user: UsuarioLista & { id: number },
  cierre: { usuario_id: number; agencia_id: number },
): boolean {
  if (cierre.usuario_id === user.id) return false;
  if (user.rol === "dueno") return true;
  return user.rol === "administrador" && user.agenciaId === cierre.agencia_id;
}

/** Fecha de hoy en Lima según la base de datos (la misma que usan los pagos). */
export async function hoyLima(q: Q): Promise<string> {
  return (
    await q<{ hoy: string }>("SELECT to_char((now() AT TIME ZONE 'America/Lima')::date, 'YYYY-MM-DD') AS hoy")
  )[0].hoy;
}

/**
 * Serializa el cierre y los cobros en efectivo de una persona en un día: mientras uno cierra,
 * no puede entrar un cobro que quedaría fuera del arqueo.
 */
export async function bloquearCaja(q: Q, usuarioId: number, fecha: string): Promise<void> {
  await q("SELECT pg_advisory_xact_lock(hashtext($1))", [`caja:${usuarioId}:${fecha}`]);
}

export async function cajaCerrada(q: Q, usuarioId: number, fecha: string): Promise<boolean> {
  const r = await q("SELECT 1 FROM cierres_caja WHERE usuario_id = $1 AND fecha = $2::date", [usuarioId, fecha]);
  return r.length > 0;
}

/** Cobros en efectivo de una persona en un día: cantidad y total en céntimos. */
/**
 * Lo que debe haber en caja: cobros en efectivo del día menos lo devuelto en efectivo ese día
 * (excesos de Yape que se devolvieron en billetes desde esta caja).
 */
export async function totalEfectivo(
  q: Q,
  usuarioId: number,
  fecha: string,
): Promise<{ cobros: number; totalC: number; devolucionesC: number }> {
  const r = await q<{ cobros: number; total: string; devuelto: string }>(
    `SELECT (SELECT count(*)::int FROM pagos
               WHERE registrado_por = $1 AND medio = 'efectivo' AND fecha_pago = $2::date) AS cobros,
            (SELECT COALESCE(sum(monto + igv), 0) FROM pagos
               WHERE registrado_por = $1 AND medio = 'efectivo' AND fecha_pago = $2::date) AS total,
            (SELECT COALESCE(sum(exceso), 0) FROM avisos_yape
               WHERE devuelto_por = $1 AND devuelto_medio = 'efectivo' AND devuelto_fecha = $2::date) AS devuelto`,
    [usuarioId, fecha],
  );
  const cobradoC = Math.round(Number(r[0].total) * 100);
  const devolucionesC = Math.round(Number(r[0].devuelto) * 100);
  return { cobros: r[0].cobros, totalC: cobradoC - devolucionesC, devolucionesC };
}

export type ResultadoCaja = { ok: true } | { ok: false; mensaje: string; errores?: { contado?: string; observacion?: string } };

/** Cierra la caja de hoy de quien está conectado. */
export async function cerrarCajaTx(
  q: Q,
  user: UsuarioLista & { id: number },
  contado: string,
  observacion: string,
): Promise<ResultadoCaja> {
  if ((user.rol !== "agente" && user.rol !== "administrador") || user.agenciaId === null) {
    return { ok: false, mensaje: "Solo el agente o el administrador de una sucursal tienen caja." };
  }
  const hoy = await hoyLima(q);
  await bloquearCaja(q, user.id, hoy);
  if (await cajaCerrada(q, user.id, hoy)) return { ok: false, mensaje: "Su caja de hoy ya está cerrada." };

  const { cobros, totalC } = await totalEfectivo(q, user.id, hoy);
  const ev = evaluarCierre(totalC, contado, observacion);
  if (!ev.ok) return { ok: false, mensaje: "Revise los datos del cierre.", errores: ev.errores };

  await q(
    `INSERT INTO cierres_caja (usuario_id, agencia_id, fecha, cobros, esperado, contado, observacion)
     VALUES ($1, $2, $3::date, $4, $5, $6, $7)`,
    [
      user.id,
      user.agenciaId,
      hoy,
      cobros,
      (totalC / 100).toFixed(2),
      (ev.contadoC / 100).toFixed(2),
      observacion.trim().slice(0, 500) || null,
    ],
  );
  return { ok: true };
}

/** Marca un cierre como revisado. */
export async function revisarCierreTx(
  q: Q,
  user: UsuarioLista & { id: number },
  cierreId: number,
): Promise<ResultadoCaja> {
  const r = await q<{ usuario_id: number; agencia_id: number; revisado_en: Date | null }>(
    "SELECT usuario_id, agencia_id, revisado_en FROM cierres_caja WHERE id = $1 FOR UPDATE",
    [cierreId],
  );
  const c = r[0];
  if (!c) return { ok: false, mensaje: "El cierre no existe." };
  if (!puedeRevisar(user, c)) {
    return {
      ok: false,
      mensaje:
        c.usuario_id === user.id
          ? "No puede revisar su propio cierre de caja."
          : "Solo el administrador de esa sucursal o el dueño pueden revisar este cierre.",
    };
  }
  if (c.revisado_en) return { ok: false, mensaje: "Ese cierre ya fue revisado." };
  await q("UPDATE cierres_caja SET revisado_por = $2, revisado_en = now() WHERE id = $1", [cierreId, user.id]);
  return { ok: true };
}
