import { query } from "./db";
import { aplicarJudicialAutomatico } from "./judicial";
import type { ClienteExistente } from "@/app/actions/clientes";

export type ClienteFila = {
  id: number;
  codigo: string;
  tipo: "persona" | "empresa";
  nombre: string;
  documento: string;
  telefono: string;
  agencia: string;
  estado: "En Orden" | "Moroso" | "Extrajudicial" | "Judicial";
};

const NOMBRE_SQL = `CASE WHEN c.tipo = 'persona'
                         THEN c.apellidos || ' ' || c.nombres
                         ELSE c.razon_social END`;

/**
 * Estado del cliente calculado al momento (mismas reglas que `recalcular_estado_cliente`), para no
 * depender de la columna guardada, que solo se actualiza al pagar y puede quedar desfasada.
 * Judicial: tiene un préstamo en vía judicial (pasa solo al cumplir un año sin pagar) con cuotas impagas.
 * Extrajudicial: cuota vencida impaga de un préstamo registrado hace más de 12 meses (fecha de
 * registro; en préstamos antiguos sin ella, la de aprobación).
 * Moroso: cualquier otra cuota vencida impaga. En Orden: el resto.
 */
export const ESTADO_CLIENTE_SQL = `(
  CASE
    WHEN EXISTS (
      SELECT 1 FROM cuotas cu JOIN solicitudes s ON s.id = cu.solicitud_id
       WHERE s.cliente_id = c.id AND s.judicial_en IS NOT NULL AND cu.estado <> 'Pagada'
    ) THEN 'Judicial'
    WHEN EXISTS (
      SELECT 1 FROM cuotas cu JOIN solicitudes s ON s.id = cu.solicitud_id
       WHERE s.cliente_id = c.id AND cu.estado <> 'Pagada'
         AND cu.vencimiento < (now() AT TIME ZONE 'America/Lima')::date
         AND COALESCE(s.fecha_registro, (s.decidido_en AT TIME ZONE 'America/Lima')::date)
             < ((now() AT TIME ZONE 'America/Lima')::date - INTERVAL '12 months')
    ) THEN 'Extrajudicial'
    WHEN EXISTS (
      SELECT 1 FROM cuotas cu JOIN solicitudes s ON s.id = cu.solicitud_id
       WHERE s.cliente_id = c.id AND cu.estado <> 'Pagada'
         AND cu.vencimiento < (now() AT TIME ZONE 'America/Lima')::date
    ) THEN 'Moroso'
    ELSE 'En Orden'
  END)`;

const BASE = `
  SELECT c.id, c.codigo, c.tipo,
         ${NOMBRE_SQL} AS nombre,
         COALESCE(c.dni, c.ruc) AS documento,
         c.telefono,
         a.nombre AS agencia,
         ${ESTADO_CLIENTE_SQL} AS estado
    FROM clientes c
    JOIN agencias a ON a.id = c.agencia_id`;

// En cola: el cliente registrado primero (CLI-0001) aparece primero.
const ORDEN = `ORDER BY c.id ASC`;

/** Escapa los comodines de LIKE para que el usuario no pueda usarlos. */
const esc = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/**
 * Busca clientes. Con `agenciaId` solo los de esa sucursal; sin él, todas
 * (un cliente de otra ciudad puede venir a otra sucursal).
 * - Vacío: lista completa (HU03).
 * - Solo dígitos: coincidencia EXACTA por DNI o RUC.
 * - Otro texto: coincidencia parcial por nombre, apellidos o razón social,
 *   sin distinguir mayúsculas ni tildes. Cada palabra debe aparecer.
 */
export async function buscarClientes(
  texto: string,
  agenciaId: number | null = null,
): Promise<ClienteFila[]> {
  // Estado al día: los que cumplieron un año sin pagar pasan antes a vía judicial.
  await aplicarJudicialAutomatico(query);
  const q = texto.trim().replace(/\s+/g, " ").slice(0, 100);
  const params: unknown[] = [];
  const condiciones: string[] = [];

  if (/^\d+$/.test(q)) {
    params.push(q);
    condiciones.push(`(c.dni = $1 OR c.ruc = $1)`);
  } else if (q) {
    for (const palabra of q.split(" ").slice(0, 6)) {
      params.push(esc(palabra));
      condiciones.push(
        `unaccent(lower(concat_ws(' ', c.nombres, c.apellidos, c.razon_social)))
           LIKE '%' || unaccent(lower($${params.length})) || '%'`,
      );
    }
  }
  if (agenciaId !== null) {
    params.push(agenciaId);
    condiciones.push(`c.agencia_id = $${params.length}`);
  }

  const where = condiciones.length ? `WHERE ${condiciones.join(" AND ")}` : "";
  return query<ClienteFila>(`${BASE} ${where} ${ORDEN}`, params);
}

/** Cliente ya registrado con ese DNI (persona) o RUC (empresa), en cualquier sucursal. */
export async function buscarPorDocumento(
  tipo: "dni" | "ruc",
  numero: string,
): Promise<ClienteExistente | null> {
  const columna = tipo === "dni" ? "c.dni" : "c.ruc";
  const rows = await query<ClienteExistente>(
    `SELECT c.id, c.codigo, c.tipo, ${NOMBRE_SQL} AS nombre, COALESCE(c.dni, c.ruc) AS documento
       FROM clientes c WHERE ${columna} = $1`,
    [numero],
  );
  return rows[0] ?? null;
}
