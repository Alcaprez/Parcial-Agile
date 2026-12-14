// Vía judicial automática: un préstamo pasa solo a vía judicial cuando el cliente lleva UN AÑO sin
// pagar y tiene cuotas vencidas. Ya no lo decide el administrador.
//
// "Sin pagar desde" = fecha del último pago del préstamo; si nunca pagó, su fecha de registro (que
// es libre: puede ser de hace años); en préstamos antiguos sin fecha de registro, la de aprobación.
// Se marca con la fecha en que se cumplió el año (no la de hoy) y judicial_por = NULL (automático).
// No hay tareas programadas: se aplica al consultar préstamos o clientes y antes de cobrar, así lo
// que se ve y lo que se cobra siempre está al día. Pasar a judicial no tiene vuelta atrás.
import type { QueryResultRow } from "pg";

type Q = <R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) => Promise<R[]>;

/** Meses sin pagar para pasar a vía judicial. */
export const MESES_SIN_PAGAR_JUDICIAL = 12;

/** Fecha desde la que se cuenta el año sin pagar (expresión SQL sobre `s`). */
export const SIN_PAGAR_DESDE_SQL = `COALESCE(
  (SELECT max(p.fecha_pago) FROM pagos p WHERE p.solicitud_id = s.id),
  s.fecha_registro,
  (s.decidido_en AT TIME ZONE 'America/Lima')::date
)`;

/**
 * Pasa a vía judicial los préstamos que cumplieron un año sin pagar y tienen cuotas vencidas.
 * `filtro` limita a un préstamo (por su id o por una de sus cuotas) para no tocar otros dentro de un
 * cobro. Devuelve cuántos préstamos pasaron a judicial.
 */
export async function aplicarJudicialAutomatico(
  q: Q,
  filtro: { solicitudId?: number; cuotaId?: number } = {},
): Promise<number> {
  const params: unknown[] = [];
  let soloUno = "";
  if (filtro.solicitudId !== undefined) {
    params.push(filtro.solicitudId);
    soloUno = `AND s.id = $${params.length}::int`;
  } else if (filtro.cuotaId !== undefined) {
    params.push(filtro.cuotaId);
    soloUno = `AND s.id = (SELECT solicitud_id FROM cuotas WHERE id = $${params.length}::int)`;
  }
  const r = await q<{ id: number }>(
    `WITH h AS (SELECT (now() AT TIME ZONE 'America/Lima')::date AS hoy),
     cand AS (
       SELECT s.id, ${SIN_PAGAR_DESDE_SQL} AS desde
         FROM solicitudes s
        WHERE s.estado = 'Aprobada' AND s.judicial_en IS NULL ${soloUno}
     )
     UPDATE solicitudes s
        SET judicial_en = ((c.desde + interval '${MESES_SIN_PAGAR_JUDICIAL} months')::timestamp AT TIME ZONE 'America/Lima'),
            judicial_por = NULL
       FROM cand c, h
      WHERE s.id = c.id
        AND s.judicial_en IS NULL
        AND c.desde IS NOT NULL
        AND (c.desde + interval '${MESES_SIN_PAGAR_JUDICIAL} months')::date <= h.hoy
        AND EXISTS (
          SELECT 1 FROM cuotas cu
           WHERE cu.solicitud_id = s.id AND cu.estado <> 'Pagada' AND cu.vencimiento < h.hoy
        )
     RETURNING s.id`,
    params,
  );
  return r.length;
}

/** Fecha en que se cumple el año sin pagar (YYYY-MM-DD), igual que Postgres: 29/02 + 1 año = 28/02. */
export function fechaJudicialAutomatica(desde: string): string {
  const [y, m, d] = desde.split("-").map(Number);
  const meses = m - 1 + MESES_SIN_PAGAR_JUDICIAL;
  const anio = y + Math.floor(meses / 12);
  const mes = meses % 12;
  const ultimo = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
  const dia = Math.min(d, ultimo);
  return `${String(anio).padStart(4, "0")}-${String(mes + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** true si con `desde` (último pago o registro) a `hoy` ya pasó el año sin pagar (y hay cuotas vencidas). */
export function pasaAJudicial(desde: string, hoy: string, tieneVencidas: boolean): boolean {
  return tieneVencidas && fechaJudicialAutomatica(desde) <= hoy;
}
