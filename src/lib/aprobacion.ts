// Cronograma de un préstamo aprobado: se guarda en la base dentro de la transacción de quien aprueba
// (al crear el préstamo, que ya sale aprobado, o al aprobar una solicitud antigua pendiente).
import type { QueryResultRow } from "pg";
import { generarCronograma } from "./cronograma";

type Q = <R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) => Promise<R[]>;

/** Inserta las cuotas del préstamo: método francés, una por mes desde `fechaBase` (YYYY-MM-DD). */
export async function insertarCronogramaTx(
  q: Q,
  solicitudId: number,
  monto: number,
  plazo: number,
  tasa: number,
  fechaBase: string,
): Promise<void> {
  const cro = generarCronograma(monto, plazo, tasa, fechaBase);
  await q(
    `INSERT INTO cuotas (solicitud_id, numero, vencimiento, capital, interes, total)
     SELECT $1, x.n, x.v, x.c, x.i, x.tot
       FROM unnest($2::int[], $3::date[], $4::numeric[], $5::numeric[], $6::numeric[])
            AS x(n, v, c, i, tot)`,
    [
      solicitudId,
      cro.map((c) => c.numero),
      cro.map((c) => c.vencimiento),
      cro.map((c) => c.capital),
      cro.map((c) => c.interes),
      cro.map((c) => c.total),
    ],
  );
}
