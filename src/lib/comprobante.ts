// Carga de un comprobante desde la base de datos (lo usan la página y el envío por correo).
import { query } from "./db";
import { describirDevolucion } from "./devolucion";
import type { DatosComprobante } from "./comprobanteVista";
import { calcularDeuda, moraTrasPago } from "./mora";

type Fila = {
  id: number;
  comprobante: string;
  monto: string;
  igv: string;
  mora_aplicada: string;
  cuota_aplicada: string;
  medio: string;
  referencia: string | null;
  efectivo_recibido: string | null;
  yape_recibido: string | null;
  exceso: string | null;
  exceso_devuelto_en: Date | null;
  exceso_devuelto_medio: string | null;
  exceso_devuelto_ref: string | null;
  fecha_pago: string;
  pagado_en: Date;
  correo_enviado_a: string | null;
  correo_enviado_en: Date | null;
  cuota_id: number;
  numero: number;
  total: string;
  vencimiento: string;
  plazo_meses: number;
  sol_codigo: string;
  agencia_id: number;
  agencia: string;
  cliente: string;
  tipo_doc: string;
  documento: string;
  correo: string;
  cajero: string;
};

export type ComprobanteCargado = {
  datos: DatosComprobante;
  agenciaId: number;
  correoCliente: string;
  enviadoA: string | null;
  enviadoEn: Date | null;
};

export async function cargarComprobante(solicitudId: number, pagoId: number): Promise<ComprobanteCargado | null> {
  const rows = await query<Fila>(
    `SELECT p.id, p.comprobante, p.monto, COALESCE(NULLIF(p.igv, 0), ip.igv, 0) AS igv, p.mora_aplicada, p.cuota_aplicada, p.medio, p.referencia, p.efectivo_recibido,
            to_char(p.fecha_pago, 'YYYY-MM-DD') AS fecha_pago, p.pagado_en, p.correo_enviado_a, p.correo_enviado_en,
            cu.id AS cuota_id, cu.numero, cu.total, to_char(cu.vencimiento, 'YYYY-MM-DD') AS vencimiento,
            s.plazo_meses, s.codigo AS sol_codigo, s.agencia_id, ag.nombre AS agencia,
            CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END AS cliente,
            CASE WHEN c.tipo = 'persona' THEN 'DNI' ELSE 'RUC' END AS tipo_doc,
            COALESCE(c.dni, c.ruc) AS documento, c.correo, u.nombre AS cajero,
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
      WHERE p.id = $1 AND p.solicitud_id = $2`,
    [pagoId, solicitudId],
  );
  const f = rows[0];
  if (!f) return null;

  // Saldo de la cuota justo después de este pago (con los pagos hasta este, inclusive).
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
  // Si la cuota figura pagada y este fue su último pago, está cancelada aunque se haya
  // cobrado con la regla de redondeo anterior.
  const cierre = await query(
    "SELECT 1 FROM cuotas WHERE id = $1 AND estado = 'Pagada' AND NOT EXISTS (SELECT 1 FROM pagos WHERE cuota_id = $1 AND id > $2)",
    [f.cuota_id, f.id],
  );
  const cuotaCancelada = d.pagada || cierre.length > 0;

  return {
    datos: {
      comprobante: f.comprobante,
      pagadoEn: f.pagado_en,
      agencia: f.agencia,
      cliente: f.cliente,
      tipoDoc: f.tipo_doc,
      documento: f.documento,
      prestamo: f.sol_codigo,
      cuota: f.numero,
      plazoMeses: f.plazo_meses,
      vencimiento: f.vencimiento,
      moraAplicada: Number(f.mora_aplicada),
      cuotaAplicada: Number(f.cuota_aplicada),
      monto: Number(f.monto),
      igv: Number(f.igv),
      medio: f.medio,
      referencia: f.referencia,
      efectivoRecibido: f.efectivo_recibido === null ? null : Number(f.efectivo_recibido),
      yapeRecibido: f.yape_recibido === null ? null : Number(f.yape_recibido),
      exceso: Number(f.exceso ?? 0),
      excesoDevueltoEn: f.exceso_devuelto_en,
      excesoDevueltoComo: describirDevolucion(f.exceso_devuelto_medio, f.exceso_devuelto_ref),
      saldoDespues: d.deuda,
      cuotaCancelada,
      mora: cuotaCancelada ? null : moraTrasPago(d, f.fecha_pago),
      cajero: f.cajero,
    },
    agenciaId: f.agencia_id,
    correoCliente: f.correo,
    enviadoA: f.correo_enviado_a,
    enviadoEn: f.correo_enviado_en,
  };
}
