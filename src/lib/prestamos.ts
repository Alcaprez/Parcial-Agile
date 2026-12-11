import { query } from "./db";
import type { Rol } from "./session";
import {
  calcularDeuda,
  colorCuota,
  type ColorCuota,
  type DeudaCuota,
  type PagoCuota,
} from "./mora";

export type FiltroAgencia = "mia" | "todas";
export type FiltroEstado = "activos" | "pagados" | "judiciales" | "todos";
export type EstadoPrestamo = "Vigente" | "Moroso" | "Pagado" | "Judicial";

export const FILTROS_ESTADO: { valor: FiltroEstado; etiqueta: string }[] = [
  { valor: "activos", etiqueta: "Vigentes y morosos" },
  { valor: "pagados", etiqueta: "Pagados" },
  { valor: "judiciales", etiqueta: "Judiciales" },
  { valor: "todos", etiqueta: "Todos" },
];

export type UsuarioLista = { rol: Rol; agenciaId: number | null };

export type Consulta = {
  q: string;
  agencia: FiltroAgencia;
  estado: FiltroEstado;
  /** true = vista inicial (sucursal propia, vigentes del mes + morosos). */
  inicial: boolean;
};

const ESTADOS: FiltroEstado[] = ["activos", "pagados", "judiciales", "todos"];
const esc = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/**
 * Vista inicial (sin búsqueda): préstamos de la sucursal del usuario, con cuotas del mes actual
 * y las atrasadas; sin pagados ni judiciales y sin clientes de otras sucursales.
 * En cuanto el usuario busca o cambia un filtro se consulta sobre todo el historial.
 */
export function parseConsulta(
  sp: { q?: unknown; agencia?: unknown; estado?: unknown },
  user: UsuarioLista,
): Consulta {
  const q = (typeof sp.q === "string" ? sp.q : "").trim().replace(/\s+/g, " ").slice(0, 100);
  const tieneAgencia = user.agenciaId !== null;
  const agParam = sp.agencia === "mia" || sp.agencia === "todas" ? sp.agencia : undefined;
  const estParam = ESTADOS.find((e) => e === sp.estado);

  const agenciaPorDefecto: FiltroAgencia = tieneAgencia ? "mia" : "todas";
  let agencia: FiltroAgencia = agParam ?? (q ? "todas" : agenciaPorDefecto);
  if (!tieneAgencia) agencia = "todas";
  const estado: FiltroEstado = estParam ?? (q ? "todos" : "activos");

  const inicial = !estParam && q === "" && agencia === agenciaPorDefecto && estado === "activos";
  return { q, agencia, estado, inicial };
}

export type FilaCuota = {
  cuotaId: number;
  numero: number;
  vencimiento: string;
  total: number;
  pagada: boolean;
  solicitudId: number;
  codigo: string;
  plazo: number;
  agencia: string;
  agenciaId: number;
  clienteId: number;
  codCliente: string;
  cliente: string;
  documento: string;
  estadoPrestamo: EstadoPrestamo;
  color: ColorCuota;
  deuda: DeudaCuota;
  puedePagar: boolean;
};

export type ResultadoLista = {
  hoy: string;
  filas: FilaCuota[];
  truncado: boolean;
  conteo: { rojo: number; amarillo: number; verde: number; negro: number };
};

export const LIMITE_FILAS = 500;

type FilaSql = {
  cuota_id: number;
  numero: number;
  vencimiento: string;
  total: string;
  pagada: boolean;
  solicitud_id: number;
  codigo: string;
  plazo_meses: number;
  agencia: string;
  agencia_id: number;
  cliente_id: number;
  cod_cliente: string;
  cliente: string;
  documento: string;
  judicial: boolean;
  pagado: boolean;
  moroso: boolean;
  hoy: string;
};

export function estadoPrestamo(f: { judicial: boolean; pagado: boolean; moroso: boolean }): EstadoPrestamo {
  if (f.judicial) return "Judicial";
  if (f.pagado) return "Pagado";
  return f.moroso ? "Moroso" : "Vigente";
}

export function puedeCobrar(user: UsuarioLista, agenciaIdPrestamo: number): boolean {
  return (
    (user.rol === "agente" || user.rol === "administrador") &&
    user.agenciaId !== null &&
    user.agenciaId === agenciaIdPrestamo
  );
}

export async function pagosPorCuota(cuotaIds: number[]): Promise<Map<number, PagoCuota[]>> {
  const mapa = new Map<number, PagoCuota[]>();
  if (cuotaIds.length === 0) return mapa;
  const rows = await query<{ cuota_id: number; fecha: string; monto: string }>(
    `SELECT cuota_id, to_char(fecha_pago, 'YYYY-MM-DD') AS fecha, monto
       FROM pagos WHERE cuota_id = ANY($1::int[]) ORDER BY id`,
    [cuotaIds],
  );
  for (const r of rows) {
    const l = mapa.get(r.cuota_id) ?? [];
    l.push({ fecha: r.fecha, monto: Number(r.monto) });
    mapa.set(r.cuota_id, l);
  }
  return mapa;
}

export async function listarPrestamos(c: Consulta, user: UsuarioLista): Promise<ResultadoLista> {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };

  const where: string[] = ["s.estado = 'Aprobada'"];

  // Sucursal
  if (c.agencia === "mia" && user.agenciaId !== null) where.push(`s.agencia_id = ${p(user.agenciaId)}::int`);

  // Búsqueda por texto: DNI/RUC exacto o nombre, razón social, código de cliente o de préstamo.
  if (c.q) {
    if (/^\d+$/.test(c.q)) {
      const n = p(c.q);
      where.push(`(c.dni = ${n} OR c.ruc = ${n} OR c.rep_dni = ${n})`);
    } else {
      for (const palabra of c.q.split(" ").slice(0, 6)) {
        where.push(
          `unaccent(lower(concat_ws(' ', c.nombres, c.apellidos, c.razon_social, c.codigo, s.codigo)))
             LIKE '%' || unaccent(lower(${p(esc(palabra))})) || '%'`,
        );
      }
    }
  }

  if (c.inicial) {
    // Vista inicial: ni judiciales ni pagados. Excepción: lo que se pagó este mismo mes sigue
    // visible (en negro) hasta que termine el mes, para que el cambio de color se pueda ver.
    where.push("s.judicial_en IS NULL");
    where.push("(NOT pr.pagado OR pr.ultimo_pago >= date_trunc('month', h.hoy)::date)");
    where.push(`(
      (cu.vencimiento >= date_trunc('month', h.hoy)::date
        AND cu.vencimiento < (date_trunc('month', h.hoy) + interval '1 month')::date)
      OR (cu.vencimiento < h.hoy AND cu.estado <> 'Pagada')
      OR cu.pagada_en >= date_trunc('month', h.hoy)::date
    )`);
  } else {
    if (c.estado === "activos") where.push("s.judicial_en IS NULL AND NOT pr.pagado");
    else if (c.estado === "pagados") where.push("s.judicial_en IS NULL AND pr.pagado");
    else if (c.estado === "judiciales") where.push("s.judicial_en IS NOT NULL");
  }

  const orden = c.inicial
    ? `ORDER BY CASE WHEN cu.estado = 'Pagada' THEN 5
                     WHEN cu.vencimiento < h.hoy THEN 1
                     WHEN cu.vencimiento = h.hoy THEN 2
                     WHEN cu.vencimiento <= date_trunc('week', h.hoy)::date + 6 THEN 3
                     ELSE 4 END,
                cu.vencimiento, s.id, cu.numero`
    : "ORDER BY s.id DESC, cu.numero";

  const rows = await query<FilaSql>(
    `WITH h AS (SELECT (now() AT TIME ZONE 'America/Lima')::date AS hoy)
     SELECT cu.id AS cuota_id, cu.numero,
            to_char(cu.vencimiento, 'YYYY-MM-DD') AS vencimiento,
            cu.total, (cu.estado = 'Pagada') AS pagada,
            s.id AS solicitud_id, s.codigo, s.plazo_meses,
            ag.nombre AS agencia, s.agencia_id,
            c.id AS cliente_id, c.codigo AS cod_cliente,
            CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END AS cliente,
            COALESCE(c.dni, c.ruc) AS documento,
            (s.judicial_en IS NOT NULL) AS judicial,
            pr.pagado, pr.moroso,
            to_char(h.hoy, 'YYYY-MM-DD') AS hoy
       FROM h, cuotas cu
       JOIN solicitudes s ON s.id = cu.solicitud_id
       JOIN clientes c ON c.id = s.cliente_id
       JOIN agencias ag ON ag.id = s.agencia_id
       CROSS JOIN LATERAL (
         SELECT NOT bool_or(x.estado <> 'Pagada') AS pagado,
                bool_or(x.estado <> 'Pagada' AND x.vencimiento < h.hoy) AS moroso,
                max(x.pagada_en) AS ultimo_pago
           FROM cuotas x WHERE x.solicitud_id = s.id
       ) pr
      WHERE ${where.join(" AND ")}
      ${orden}
      LIMIT ${LIMITE_FILAS + 1}`,
    params,
  );

  const truncado = rows.length > LIMITE_FILAS;
  const visibles = truncado ? rows.slice(0, LIMITE_FILAS) : rows;
  const hoy = visibles[0]?.hoy ?? (await horaLima());
  const pagos = await pagosPorCuota(visibles.map((r) => r.cuota_id));

  const conteo = { rojo: 0, amarillo: 0, verde: 0, negro: 0 };
  const filas: FilaCuota[] = visibles.map((r) => {
    const deuda = calcularDeuda(r.vencimiento, Number(r.total), pagos.get(r.cuota_id) ?? [], hoy);
    const pagada = r.pagada || deuda.pagada;
    const color = colorCuota(r.vencimiento, pagada, hoy);
    if (color !== "ninguno") conteo[color]++;
    return {
      cuotaId: r.cuota_id,
      numero: r.numero,
      vencimiento: r.vencimiento,
      total: Number(r.total),
      pagada,
      solicitudId: r.solicitud_id,
      codigo: r.codigo,
      plazo: r.plazo_meses,
      agencia: r.agencia,
      agenciaId: r.agencia_id,
      clienteId: r.cliente_id,
      codCliente: r.cod_cliente,
      cliente: r.cliente,
      documento: r.documento,
      estadoPrestamo: estadoPrestamo(r),
      color,
      deuda,
      puedePagar: !pagada && puedeCobrar(user, r.agencia_id),
    };
  });

  return { hoy, filas, truncado, conteo };
}

export async function horaLima(): Promise<string> {
  const r = await query<{ hoy: string }>(
    "SELECT to_char((now() AT TIME ZONE 'America/Lima')::date, 'YYYY-MM-DD') AS hoy",
  );
  return r[0].hoy;
}

/* ---------------- Detalle de un préstamo ---------------- */

export type CuotaDetalle = {
  cuotaId: number;
  numero: number;
  vencimiento: string;
  capital: number;
  interes: number;
  total: number;
  pagada: boolean;
  pagadaEn: string | null;
  color: ColorCuota;
  deuda: DeudaCuota;
};

export type PagoDetalle = {
  id: number;
  comprobante: string;
  cuotaNumero: number;
  monto: number;
  moraAplicada: number;
  cuotaAplicada: number;
  medio: string;
  referencia: string | null;
  pagadoEn: Date;
  registradoPor: string;
};

export type PrestamoDetalle = {
  id: number;
  codigo: string;
  monto: number;
  plazo: number;
  tasaMensual: number | null;
  aprobadoEn: Date | null;
  agenciaId: number;
  agencia: string;
  judicialEn: Date | null;
  estado: EstadoPrestamo;
  cliente: {
    id: number;
    codigo: string;
    nombre: string;
    documento: string;
    tipoDoc: "DNI" | "RUC";
    telefono: string;
  };
  hoy: string;
  cuotas: CuotaDetalle[];
  pagos: PagoDetalle[];
  totalDeuda: number;
};

export async function obtenerPrestamo(id: number): Promise<PrestamoDetalle | null> {
  const s = await query<{
    id: number;
    codigo: string;
    monto: string;
    plazo_meses: number;
    tasa_mensual: string | null;
    decidido_en: Date | null;
    agencia_id: number;
    agencia: string;
    judicial_en: Date | null;
    cliente_id: number;
    cod_cliente: string;
    tipo: "persona" | "empresa";
    nombre: string;
    dni: string | null;
    ruc: string | null;
    telefono: string;
  }>(
    `SELECT s.id, s.codigo, s.monto, s.plazo_meses, s.tasa_mensual, s.decidido_en,
            s.agencia_id, ag.nombre AS agencia, s.judicial_en,
            c.id AS cliente_id, c.codigo AS cod_cliente, c.tipo,
            CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END AS nombre,
            c.dni, c.ruc, c.telefono
       FROM solicitudes s
       JOIN clientes c ON c.id = s.cliente_id
       JOIN agencias ag ON ag.id = s.agencia_id
      WHERE s.id = $1 AND s.estado = 'Aprobada'`,
    [id],
  );
  const r = s[0];
  if (!r) return null;

  const hoy = await horaLima();
  const cuotasDb = await query<{
    id: number;
    numero: number;
    vencimiento: string;
    capital: string;
    interes: string;
    total: string;
    estado: string;
    pagada_en: string | null;
  }>(
    `SELECT id, numero, to_char(vencimiento, 'YYYY-MM-DD') AS vencimiento, capital, interes, total, estado,
            to_char(pagada_en, 'YYYY-MM-DD') AS pagada_en
       FROM cuotas WHERE solicitud_id = $1 ORDER BY numero`,
    [id],
  );
  const pagosMapa = await pagosPorCuota(cuotasDb.map((c) => c.id));

  const cuotas: CuotaDetalle[] = cuotasDb.map((c) => {
    const deuda = calcularDeuda(c.vencimiento, Number(c.total), pagosMapa.get(c.id) ?? [], hoy);
    const pagada = c.estado === "Pagada" || deuda.pagada;
    return {
      cuotaId: c.id,
      numero: c.numero,
      vencimiento: c.vencimiento,
      capital: Number(c.capital),
      interes: Number(c.interes),
      total: Number(c.total),
      pagada,
      pagadaEn: c.pagada_en,
      color: colorCuota(c.vencimiento, pagada, hoy),
      deuda,
    };
  });

  const pagos = await query<{
    id: number;
    comprobante: string;
    numero: number;
    monto: string;
    mora_aplicada: string;
    cuota_aplicada: string;
    medio: string;
    referencia: string | null;
    pagado_en: Date;
    registrado_por: string;
  }>(
    `SELECT p.id, p.comprobante, cu.numero, p.monto, p.mora_aplicada, p.cuota_aplicada,
            p.medio, p.referencia, p.pagado_en, u.nombre AS registrado_por
       FROM pagos p
       JOIN cuotas cu ON cu.id = p.cuota_id
       JOIN usuarios u ON u.id = p.registrado_por
      WHERE p.solicitud_id = $1
      ORDER BY p.id DESC`,
    [id],
  );

  const pagado = cuotas.length > 0 && cuotas.every((c) => c.pagada);
  const moroso = cuotas.some((c) => !c.pagada && c.vencimiento < hoy);

  return {
    id: r.id,
    codigo: r.codigo,
    monto: Number(r.monto),
    plazo: r.plazo_meses,
    tasaMensual: r.tasa_mensual !== null ? Number(r.tasa_mensual) : null,
    aprobadoEn: r.decidido_en,
    agenciaId: r.agencia_id,
    agencia: r.agencia,
    judicialEn: r.judicial_en,
    estado: estadoPrestamo({ judicial: r.judicial_en !== null, pagado, moroso }),
    cliente: {
      id: r.cliente_id,
      codigo: r.cod_cliente,
      nombre: r.nombre,
      documento: (r.tipo === "persona" ? r.dni : r.ruc) ?? "",
      tipoDoc: r.tipo === "persona" ? "DNI" : "RUC",
      telefono: r.telefono,
    },
    hoy,
    cuotas,
    pagos: pagos.map((p) => ({
      id: p.id,
      comprobante: p.comprobante,
      cuotaNumero: p.numero,
      monto: Number(p.monto),
      moraAplicada: Number(p.mora_aplicada),
      cuotaAplicada: Number(p.cuota_aplicada),
      medio: p.medio,
      referencia: p.referencia,
      pagadoEn: p.pagado_en,
      registradoPor: p.registrado_por,
    })),
    totalDeuda: Math.round(cuotas.filter((c) => !c.pagada).reduce((a, c) => a + c.deuda.deuda * 100, 0)) / 100,
  };
}