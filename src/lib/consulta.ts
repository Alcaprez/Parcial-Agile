// Búsqueda y filtros de la lista de préstamos (lógica pura, sin base de datos).
import type { Rol } from "./session";

export type FiltroAgencia = "mia" | "todas";
export type FiltroEstado = "inicial" | "pagados" | "judiciales" | "todos";
export type FiltroColor = "rojo" | "amarillo" | "verde" | "negro";
export type EstadoPrestamo = "Vigente" | "Moroso" | "Pagado" | "Judicial";

export const FILTROS_ESTADO: { valor: FiltroEstado; etiqueta: string }[] = [
  { valor: "inicial", etiqueta: "Vigentes y morosos" },
  { valor: "pagados", etiqueta: "Pagados" },
  { valor: "judiciales", etiqueta: "Judiciales" },
  { valor: "todos", etiqueta: "Todos" },
];

export type UsuarioLista = { rol: Rol; agenciaId: number | null };

export type Consulta = {
  q: string;
  agencia: FiltroAgencia;
  estado: FiltroEstado;
  /** Si se pulsó un contador de la leyenda, solo se muestran las filas de ese color. */
  color: FiltroColor | null;
  /** true = vista inicial (sucursal propia, mes actual + morosos, sin texto). */
  inicial: boolean;
};

const ESTADOS: FiltroEstado[] = ["inicial", "pagados", "judiciales", "todos"];
const COLORES: FiltroColor[] = ["rojo", "amarillo", "verde", "negro"];
const limpiar = (v: unknown) => (typeof v === "string" ? v : "").trim().replace(/\s+/g, " ").slice(0, 100);

/**
 * Decide qué se lista a partir de la búsqueda y los filtros.
 *
 * - Sin texto y con los filtros por defecto ("mi sucursal" + "mes actual y morosos") se muestra la
 *   VISTA INICIAL. No salen los pagados, los judiciales ni los de otras sucursales.
 * - Al escribir un texto NUEVO se busca en TODO (todas las sucursales y todos los estados, pagados
 *   y judiciales incluidos: "a menos que los busque"). Los selectores se muestran en "Todas" y
 *   "Todos" porque eso es lo que se aplicó.
 * - Si el texto es el mismo de la búsqueda anterior (`qprev`), el usuario solo movió un filtro:
 *   los filtros mandan y refinan el resultado.
 */
export function parseConsulta(
  sp: { q?: unknown; qprev?: unknown; agencia?: unknown; estado?: unknown; color?: unknown },
  user: UsuarioLista,
): Consulta {
  const q = limpiar(sp.q);
  const previo = limpiar(sp.qprev);
  const textoNuevo = q !== "" && q !== previo;
  const tieneAgencia = user.agenciaId !== null;
  const agParam = sp.agencia === "mia" || sp.agencia === "todas" ? sp.agencia : undefined;
  const estParam = ESTADOS.find((e) => e === sp.estado);
  const color = COLORES.find((c) => c === sp.color) ?? null;

  const agenciaPorDefecto: FiltroAgencia = tieneAgencia ? "mia" : "todas";
  let agencia: FiltroAgencia;
  let estado: FiltroEstado;
  if (textoNuevo) {
    agencia = "todas";
    estado = "todos";
  } else {
    agencia = agParam ?? (q ? "todas" : agenciaPorDefecto);
    estado = estParam ?? (q ? "todos" : "inicial");
  }
  if (!tieneAgencia) agencia = "todas";

  // Se calcula con lo aplicado, no con lo que vino en la URL.
  const inicial = q === "" && agencia === agenciaPorDefecto && estado === "inicial" && color === null;
  return { q, agencia, estado, color, inicial };
}

