import { query } from "./db";
import { describirDevolucion } from "./devolucion";
import { calcularDeuda, moraTrasPago, type MoraTrasPago } from "./mora";

/** Los mismos datos que muestra la página del comprobante (/prestamos/[id]/comprobante/[pagoId]). */
export type DatosComprobante = {
  pagoId: number;
  solicitudId: number;
  comprobante: string;
  /** Lo aplicado a la cuota (mora + abono), sin IGV. */
  monto: number;
  /** IGV (18 %) cobrado aparte con Flow; 0 si no hubo. */
  igv?: number;
  moraCobrada: number;
  abonoCuota: number;
  medio: "efectivo" | "yape" | "transferencia";
  referencia: string | null;
  efectivoRecibido: number | null;
  yapeRecibido?: number | null;
  exceso?: number;
  excesoDevueltoEn?: Date | null;
  /** "Yape (op. 123456)"; vacío si no se registró el medio. */
  excesoDevueltoComo?: string;
  pagadoEn: Date;
  numeroCuota: number;
  plazoMeses: number;
  /** YYYY-MM-DD */
  vencimiento: string;
  solicitud: string;
  agencia: string;
  cliente: string;
  tipoDoc: string;
  documento: string;
  cajero: string;
  /** Correo actual del cliente (su ficha): a donde se envía el comprobante. */
  correo: string;
  saldoDespues: number;
  cuotaCancelada: boolean;
  mora: MoraTrasPago;
};

type Fila = {
  id: number;
  solicitud_id: number;
  comprobante: string;
  monto: string;
  igv: string;
  mora_aplicada: string;
  cuota_aplicada: string;
  medio: DatosComprobante["medio"];
  referencia: string | null;
  efectivo_recibido: string | null;
  yape_recibido: string | null;
  exceso: string | null;
  exceso_devuelto_en: Date | null;
  exceso_devuelto_medio: string | null;
  exceso_devuelto_ref: string | null;
  fecha_pago: string;
  pagado_en: Date;
  cuota_id: number;
  numero: number;
  total: string;
  vencimiento: string;
  plazo_meses: number;
  sol_codigo: string;
  correo: string;
  agencia: string;
  cliente: string;
  tipo_doc: string;
  documento: string;
  cajero: string;
};

/**
 * Carga un pago con el mismo cálculo que usa la página del comprobante (saldo tras el pago, cuota
 * cancelada y estado de la mora), para que el PDF y el correo coincidan con lo que se ve en la web.
 */
export async function cargarComprobante(pagoId: number): Promise<DatosComprobante | null> {
  const rows = await query<Fila>(
    `SELECT p.id, p.solicitud_id, p.comprobante, p.monto, COALESCE(NULLIF(p.igv, 0), ip.igv, 0) AS igv, p.mora_aplicada, p.cuota_aplicada, p.medio, p.referencia,
            p.efectivo_recibido, to_char(p.fecha_pago, 'YYYY-MM-DD') AS fecha_pago, p.pagado_en,
            cu.id AS cuota_id, cu.numero, cu.total, to_char(cu.vencimiento, 'YYYY-MM-DD') AS vencimiento,
            s.plazo_meses, s.codigo AS sol_codigo, c.correo, ag.nombre AS agencia,
            CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END AS cliente,
            CASE WHEN c.tipo = 'persona' THEN 'DNI' ELSE 'RUC' END AS tipo_doc,
            COALESCE(c.dni, c.ruc) AS documento, u.nombre AS cajero,
            ay.monto AS yape_recibido, ay.exceso, ay.devuelto_en AS exceso_devuelto_en,
            ay.devuelto_medio AS exceso_devuelto_medio, ay.devuelto_referencia AS exceso_devuelto_ref
       FROM pagos p
       JOIN cuotas cu ON cu.id = p.cuota_id
       JOIN solicitudes s ON s.id = p.solicitud_id
       JOIN clientes c ON c.id = s.cliente_id
       JOIN agencias ag ON ag.id = p.agencia_id
       JOIN usuarios u ON u.id = p.registrado_por
       LEFT JOIN intenciones_pago ip ON ip.clave_idempotencia = p.clave
       LEFT JOIN avisos_yape ay ON ay.pago_id = p.id
      WHERE p.id = $1`,
    [pagoId],
  );
  const f = rows[0];
  if (!f) return null;

  const hasta = await query<{ fecha: string; monto: string }>(
    "SELECT to_char(fecha_pago, 'YYYY-MM-DD') AS fecha, monto FROM pagos WHERE cuota_id = $1 AND id <= $2 ORDER BY id",
    [f.cuota_id, f.id],
  );
  const d = calcularDeuda(
    f.vencimiento,
    Number(f.total),
    hasta.map((h) => ({ fecha: h.fecha, monto: Number(h.monto) })),
    f.fecha_pago,
  );
  const cierre = await query(
    "SELECT 1 FROM cuotas WHERE id = $1 AND estado = 'Pagada' AND NOT EXISTS (SELECT 1 FROM pagos WHERE cuota_id = $1 AND id > $2)",
    [f.cuota_id, f.id],
  );
  const cuotaCancelada = d.pagada || cierre.length > 0;

  return {
    pagoId: f.id,
    solicitudId: f.solicitud_id,
    comprobante: f.comprobante,
    monto: Number(f.monto),
    igv: Number(f.igv),
    moraCobrada: Number(f.mora_aplicada),
    abonoCuota: Number(f.cuota_aplicada),
    medio: f.medio,
    referencia: f.referencia,
    efectivoRecibido: f.efectivo_recibido === null ? null : Number(f.efectivo_recibido),
    yapeRecibido: f.yape_recibido === null ? null : Number(f.yape_recibido),
    exceso: Number(f.exceso ?? 0),
    excesoDevueltoEn: f.exceso_devuelto_en,
      excesoDevueltoComo: describirDevolucion(f.exceso_devuelto_medio, f.exceso_devuelto_ref),
    pagadoEn: new Date(f.pagado_en),
    numeroCuota: f.numero,
    plazoMeses: f.plazo_meses,
    vencimiento: f.vencimiento,
    solicitud: f.sol_codigo,
    agencia: f.agencia,
    cliente: f.cliente,
    tipoDoc: f.tipo_doc,
    documento: f.documento,
    cajero: f.cajero,
    correo: f.correo,
    saldoDespues: d.deuda,
    cuotaCancelada,
    mora: cuotaCancelada ? null : moraTrasPago(d, f.fecha_pago),
  };
}
