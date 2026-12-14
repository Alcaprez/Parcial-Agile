import { query } from "./db";
import { aplicarJudicialAutomatico } from "./judicial";
import {
  calcularDeuda,
  colorCuota,
  colorPrestamo,
  type ColorCuota,
  type DeudaCuota,
  type PagoCuota,
} from "./mora";

import type { Consulta, EstadoPrestamo, UsuarioLista } from "./consulta";
export * from "./consulta";

const esc = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/**
 * Una fila = un préstamo. El color es del préstamo completo (ver `colorPrestamo`) y la fila muestra
 * la cuota que corresponde a ese color:
 *  - rojo / amarillo / verde / sin color: la cuota pendiente más antigua (la que toca cobrar);
 *  - negro con cuotas por pagar: la cuota ya pagada de este mes, más la próxima por cobrar;
 *  - negro y cancelado: la última cuota pagada.
 */
export type FilaPrestamo = {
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
  cuotasPagadas: number;
  cuotasVencidas: number;
  saldoPrestamo: number;
  /* Cuota mostrada */
  cuotaId: number;
  numero: number;
  vencimiento: string;
  total: number;
  pagada: boolean;
  pagadaEn: string | null;
  color: ColorCuota;
  deuda: DeudaCuota;
  /** Si la fila muestra una cuota ya pagada y quedan cuotas por cobrar: la próxima. */
  proxCuotaId: number | null;
  proxNumero: number | null;
  proxVence: string | null;
  puedePagar: boolean;
  /** En vía judicial: sus cuotas no se muestran ni se cobran; solo se puede abrir ("Ver"). */
  judicial: boolean;
};

export type ResultadoLista = {
  hoy: string;
  filas: FilaPrestamo[];
  truncado: boolean;
  /** Cantidad de préstamos por color entre todos los que coinciden (antes de filtrar por color). */
  conteo: { rojo: number; amarillo: number; verde: number; negro: number };
};

export const LIMITE_FILAS = 300;

type CuotaJson = { id: number; numero: number; vencimiento: string; total: number | string; pagada_en?: string | null };

type FilaSql = {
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
  cuotas_pagadas: number;
  cuotas_vencidas: number;
  saldo_prestamo: string;
  hoy: string;
  /** Cuota pendiente más antigua. */
  pe: CuotaJson | null;
  /** Cuota pagada de este mes (por vencimiento o por fecha de pago). */
  pm: CuotaJson | null;
  /** Última cuota pagada. */
  pu: CuotaJson | null;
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

/** Orden de los colores en SQL: 1 rojo, 2 amarillo, 3 verde, 4 sin color, 5 negro, 6 cancelado. */
const RANGO_COLOR_SQL = `CASE WHEN pe.id IS NULL THEN 6
                              WHEN pe.vencimiento::date < h.hoy THEN 1
                              WHEN pe.vencimiento::date = h.hoy THEN 2
                              WHEN pe.vencimiento::date <= date_trunc('week', h.hoy)::date + 6 THEN 3
                              WHEN pm.id IS NOT NULL
                                   AND pe.vencimiento::date >= (date_trunc('month', h.hoy) + interval '1 month')::date THEN 5
                              ELSE 4 END`;

export async function listarPrestamos(c: Consulta, user: UsuarioLista): Promise<ResultadoLista> {
  // Los que cumplieron un año sin pagar pasan solos a vía judicial antes de listar.
  await aplicarJudicialAutomatico(query);
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };

  const where: string[] = ["s.estado = 'Aprobada'"];

  // Sucursal
  if (c.agencia === "mia" && user.agenciaId !== null) where.push(`s.agencia_id = ${p(user.agenciaId)}::int`);

  // Búsqueda por texto. Solo dígitos: DNI/RUC exacto, DNI del representante o los últimos dígitos
  // de un código ("0007" encuentra SOL-0007). Otro texto: nombre, razón social o código.
  if (c.q) {
    if (/^\d+$/.test(c.q)) {
      const n = p(c.q);
      const alFinal = c.q.length <= 6 ? ` OR s.codigo LIKE '%' || ${n} OR c.codigo LIKE '%' || ${n}` : "";
      where.push(`(c.dni = ${n} OR c.ruc = ${n} OR c.rep_dni = ${n}${alFinal})`);
    } else {
      for (const palabra of c.q.split(" ").slice(0, 6)) {
        where.push(
          `unaccent(lower(concat_ws(' ', c.nombres, c.apellidos, c.razon_social, c.codigo, s.codigo)))
             LIKE '%' || unaccent(lower(${p(esc(palabra))})) || '%'`,
        );
      }
    }
  }

  switch (c.estado) {
    case "inicial":
      // Vigentes y morosos: solo lo que se debe cobrar. No judiciales, con alguna cuota pendiente
      // que esté vencida (moroso) o venza este mes o esta semana (aunque sea del mes siguiente).
      // Aquí NUNCA sale una cuota pagada: ni la cuota del mes ya pagada ni los préstamos
      // cancelados (esos se ven en "Pagados", "Todos" o buscándolos).
      where.push("s.judicial_en IS NULL");
      where.push(`(
        NOT pr.pagado AND pe.id IS NOT NULL AND (
          pe.vencimiento::date < (date_trunc('month', h.hoy) + interval '1 month')::date
          OR pe.vencimiento::date <= date_trunc('week', h.hoy)::date + 6
        )
      )`);
      break;
    case "pagados":
      // Pagados: el pago cuenta por mes. Entran los que ya pagaron su cuota de este mes y no deben
      // nada vencido ni de este mes (la siguiente vence el mes que viene), y los que pagaron toda
      // su deuda. No judiciales.
      where.push("s.judicial_en IS NULL");
      where.push(`(
        pr.pagado
        OR (pm.id IS NOT NULL AND pe.id IS NOT NULL
            AND pe.vencimiento::date >= (date_trunc('month', h.hoy) + interval '1 month')::date)
      )`);
      break;
    case "judiciales":
      where.push("s.judicial_en IS NOT NULL");
      break;
    default:
      break;
  }

  const porColor = c.estado === "inicial";
  const orden = porColor
    ? `ORDER BY ${RANGO_COLOR_SQL}, pe.vencimiento::date NULLS LAST, s.id`
    : "ORDER BY s.id DESC";

  const rows = await query<FilaSql>(
    `WITH h AS (SELECT (now() AT TIME ZONE 'America/Lima')::date AS hoy)
     SELECT s.id AS solicitud_id, s.codigo, s.plazo_meses,
            ag.nombre AS agencia, s.agencia_id,
            c.id AS cliente_id, c.codigo AS cod_cliente,
            CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END AS cliente,
            COALESCE(c.dni, c.ruc) AS documento,
            (s.judicial_en IS NOT NULL) AS judicial,
            pr.pagado, pr.moroso, pr.cuotas_pagadas, pr.cuotas_vencidas, pr.saldo_prestamo,
            to_char(h.hoy, 'YYYY-MM-DD') AS hoy,
            CASE WHEN pe.id IS NULL THEN NULL ELSE to_jsonb(pe) END AS pe,
            CASE WHEN pm.id IS NULL THEN NULL ELSE to_jsonb(pm) END AS pm,
            CASE WHEN pu.id IS NULL THEN NULL ELSE to_jsonb(pu) END AS pu
       FROM h, solicitudes s
       JOIN clientes c ON c.id = s.cliente_id
       JOIN agencias ag ON ag.id = s.agencia_id
       CROSS JOIN LATERAL (
         SELECT NOT bool_or(x.estado <> 'Pagada') AS pagado,
                bool_or(x.estado <> 'Pagada' AND x.vencimiento < h.hoy) AS moroso,
                count(*) FILTER (WHERE x.estado = 'Pagada')::int AS cuotas_pagadas,
                count(*) FILTER (WHERE x.estado <> 'Pagada' AND x.vencimiento < h.hoy)::int AS cuotas_vencidas,
                COALESCE(sum(x.total) FILTER (WHERE x.estado <> 'Pagada'), 0) AS saldo_prestamo
           FROM cuotas x WHERE x.solicitud_id = s.id
       ) pr
       -- Cuota pendiente más antigua
       LEFT JOIN LATERAL (
         SELECT y.id, y.numero, to_char(y.vencimiento, 'YYYY-MM-DD') AS vencimiento, y.total
           FROM cuotas y WHERE y.solicitud_id = s.id AND y.estado <> 'Pagada'
          ORDER BY y.numero LIMIT 1
       ) pe ON true
       -- Cuota pagada este mes (vencía este mes o se pagó este mes)
       LEFT JOIN LATERAL (
         SELECT y.id, y.numero, to_char(y.vencimiento, 'YYYY-MM-DD') AS vencimiento, y.total,
                to_char(y.pagada_en, 'YYYY-MM-DD') AS pagada_en
           FROM cuotas y
          WHERE y.solicitud_id = s.id AND y.estado = 'Pagada'
            AND ((y.vencimiento >= date_trunc('month', h.hoy)
                  AND y.vencimiento < date_trunc('month', h.hoy) + interval '1 month')
              OR (y.pagada_en >= date_trunc('month', h.hoy)
                  AND y.pagada_en < date_trunc('month', h.hoy) + interval '1 month'))
          ORDER BY y.numero DESC LIMIT 1
       ) pm ON true
       -- Última cuota pagada (préstamos cancelados)
       LEFT JOIN LATERAL (
         SELECT y.id, y.numero, to_char(y.vencimiento, 'YYYY-MM-DD') AS vencimiento, y.total,
                to_char(y.pagada_en, 'YYYY-MM-DD') AS pagada_en
           FROM cuotas y WHERE y.solicitud_id = s.id AND y.estado = 'Pagada'
          ORDER BY y.numero DESC LIMIT 1
       ) pu ON true
      WHERE ${where.join(" AND ")}
      ${orden}
      LIMIT ${LIMITE_FILAS + 1}`,
    params,
  );

  const truncado = rows.length > LIMITE_FILAS;
  const visibles = truncado ? rows.slice(0, LIMITE_FILAS) : rows;
  const hoy = visibles[0]?.hoy ?? (await horaLima());

  // Pagos de las cuotas que se muestran, para calcular mora y estado de cada una.
  const ids = new Set<number>();
  for (const r of visibles) for (const q of [r.pe, r.pm, r.pu]) if (q) ids.add(q.id);
  const pagos = await pagosPorCuota([...ids]);

  // En "Vigentes y morosos" solo se muestran cuotas por cobrar: siempre la pendiente más antigua.
  const soloPendientes = c.estado === "inicial";
  // En "Pagados" se muestra la cuota pagada: la del mes o, si canceló todo, la última.
  const soloPagadas = c.estado === "pagados";
  const conteo = { rojo: 0, amarillo: 0, verde: 0, negro: 0 };
  const todas: FilaPrestamo[] = visibles.flatMap((r) => {
    let color: ColorCuota = soloPagadas
      ? "negro"
      : colorPrestamo(r.pe?.vencimiento ?? null, soloPendientes ? false : r.pm !== null, hoy);
    // Cuota que se muestra: la que da el color. En negro es la cuota pagada (la del mes, o la
    // última si el préstamo está cancelado); en los demás casos, la pendiente más antigua.
    const mostrada = soloPendientes ? r.pe : color === "negro" ? (r.pm ?? r.pu ?? r.pe) : r.pe;
    // Un préstamo sin cuotas (dato incompleto) no tiene qué mostrar.
    if (!mostrada) return [];
    const cuota: CuotaJson = mostrada;
    const deuda = calcularDeuda(cuota.vencimiento, Number(cuota.total), pagos.get(cuota.id) ?? [], hoy);
    const esPagada = cuota.id !== r.pe?.id || deuda.pagada;
    // Una cuota ya cubierta por sus abonos (aún sin marcar como pagada) tampoco sale aquí.
    if (soloPendientes && esPagada) return [];
    if (esPagada) color = "negro";
    // Judicial: sin color ni contador (sus cuotas no se muestran).
    if (r.judicial) color = "ninguno";
    const mostrandoPagada = r.pe !== null && cuota.id !== r.pe.id;
    if (color !== "ninguno") conteo[color]++;
    const fila: FilaPrestamo = {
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
      cuotasPagadas: r.cuotas_pagadas,
      cuotasVencidas: r.cuotas_vencidas,
      saldoPrestamo: Number(r.saldo_prestamo),
      cuotaId: cuota.id,
      numero: cuota.numero,
      vencimiento: cuota.vencimiento,
      total: Number(cuota.total),
      pagada: esPagada,
      pagadaEn: esPagada ? (cuota.pagada_en ?? null) : null,
      color,
      deuda,
      proxCuotaId: mostrandoPagada ? r.pe!.id : null,
      proxNumero: mostrandoPagada ? r.pe!.numero : null,
      proxVence: mostrandoPagada ? r.pe!.vencimiento : null,
      puedePagar: !r.judicial && r.pe !== null && puedeCobrar(user, r.agencia_id),
      judicial: r.judicial,
    };
    return [fila];
  });

  const filas = c.color ? todas.filter((f) => f.color === c.color) : todas;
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
  /** Lo aplicado a la deuda (mora + cuota), sin IGV. */
  monto: number;
  /** IGV (18 %) cobrado aparte; el cliente pagó monto + igv. */
  igv: number;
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
  /** true = pasó solo a vía judicial (un año sin pagar). */
  judicialAuto: boolean;
  /** Fecha de registro del préstamo (YYYY-MM-DD); null en préstamos antiguos. */
  fechaRegistro: string | null;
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
  await aplicarJudicialAutomatico(query, { solicitudId: id });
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
    judicial_auto: boolean;
    fecha_registro: string | null;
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
            (s.judicial_en IS NOT NULL AND s.judicial_por IS NULL) AS judicial_auto,
            to_char(s.fecha_registro, 'YYYY-MM-DD') AS fecha_registro,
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
    igv: string;
    mora_aplicada: string;
    cuota_aplicada: string;
    medio: string;
    referencia: string | null;
    pagado_en: Date;
    registrado_por: string;
  }>(
    `SELECT p.id, p.comprobante, cu.numero, p.monto, p.igv, p.mora_aplicada, p.cuota_aplicada,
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
    judicialAuto: r.judicial_auto,
    fechaRegistro: r.fecha_registro,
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
      igv: Number(p.igv),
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