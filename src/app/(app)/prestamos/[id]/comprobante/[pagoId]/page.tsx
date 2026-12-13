import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import ReintentarBtn from "@/components/ReintentarBtn";
import { query } from "@/lib/db";
import { fechaLima, soles } from "@/lib/formato";
import { calcularDeuda, moraTrasPago, type MoraTrasPago } from "@/lib/mora";
import { ETIQUETA_MEDIO } from "@/lib/pagoValidacion";
import { usuarioActual } from "@/lib/session";
import { fechaCorta } from "@/lib/etiquetasCobranza";
import ImprimirBtn from "./ImprimirBtn";

export const metadata = { title: "Comprobante de pago — ALGARROBO" };

type Fila = {
  id: number;
  comprobante: string;
  monto: string;
  mora_aplicada: string;
  cuota_aplicada: string;
  medio: string;
  referencia: string | null;
  efectivo_recibido: string | null;
  fecha_pago: string;
  pagado_en: Date;
  cuota_id: number;
  numero: number;
  total: string;
  vencimiento: string;
  plazo_meses: number;
  sol_codigo: string;
  agencia: string;
  cliente: string;
  tipo_doc: string;
  documento: string;
  telefono: string;
  cajero: string;
};

export default async function ComprobantePage({
  params,
}: {
  params: Promise<{ id: string; pagoId: string }>;
}) {
  const user = await usuarioActual();
  if (!user) redirect("/login");

  const { id: idP, pagoId: pagoP } = await params;
  const solicitudId = Number(idP);
  const pagoId = Number(pagoP);
  if (!Number.isInteger(solicitudId) || solicitudId <= 0 || !Number.isInteger(pagoId) || pagoId <= 0) notFound();

  let f: Fila | undefined;
  let saldoDespues = 0;
  let cuotaCancelada = false;
  let mora: MoraTrasPago = null;
  try {
    const rows = await query<Fila>(
      `SELECT p.id, p.comprobante, p.monto, p.mora_aplicada, p.cuota_aplicada, p.medio, p.referencia, p.efectivo_recibido,
              to_char(p.fecha_pago, 'YYYY-MM-DD') AS fecha_pago, p.pagado_en,
              cu.id AS cuota_id, cu.numero, cu.total, to_char(cu.vencimiento, 'YYYY-MM-DD') AS vencimiento,
              s.plazo_meses, s.codigo AS sol_codigo, ag.nombre AS agencia,
              CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END AS cliente,
              CASE WHEN c.tipo = 'persona' THEN 'DNI' ELSE 'RUC' END AS tipo_doc,
              COALESCE(c.dni, c.ruc) AS documento, c.telefono, u.nombre AS cajero
         FROM pagos p
         JOIN cuotas cu ON cu.id = p.cuota_id
         JOIN solicitudes s ON s.id = p.solicitud_id
         JOIN clientes c ON c.id = s.cliente_id
         JOIN agencias ag ON ag.id = p.agencia_id
         JOIN usuarios u ON u.id = p.registrado_por
        WHERE p.id = $1 AND p.solicitud_id = $2`,
      [pagoId, solicitudId],
    );
    f = rows[0];
    if (f) {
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
      saldoDespues = d.deuda;
      // Si la cuota figura pagada y este fue su último pago, está cancelada aunque se haya
      // cobrado con la regla de redondeo anterior.
      const cierre = await query(
        "SELECT 1 FROM cuotas WHERE id = $1 AND estado = 'Pagada' AND NOT EXISTS (SELECT 1 FROM pagos WHERE cuota_id = $1 AND id > $2)",
        [f.cuota_id, f.id],
      );
      cuotaCancelada = d.pagada || cierre.length > 0;
      if (!cuotaCancelada) mora = moraTrasPago(d, f.fecha_pago);
    }
  } catch (err) {
    console.error("comprobante:", err);
    return (
      <div className="panel">
        <div className="aviso err" role="alert">
          No se pudo cargar el comprobante. Intente nuevamente.
        </div>
        <ReintentarBtn />
      </div>
    );
  }
  if (!f) notFound();

  return (
    <>
      <div className="comprobante" id="comprobante">
        <header>
          <div>
            <h1>ALGARROBO</h1>
            <div className="ayuda" style={{ color: "var(--muted)" }}>
              Comprobante de pago de cuota · Sucursal {f.agencia}
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="cod">{f.comprobante}</div>
            <div style={{ fontSize: 13 }}>{fechaLima(f.pagado_en)}</div>
          </div>
        </header>

        <dl className="detalle">
          <div>
            <dt>Cliente</dt>
            <dd>{f.cliente}</dd>
          </div>
          <div>
            <dt>{f.tipo_doc}</dt>
            <dd>{f.documento}</dd>
          </div>
          <div>
            <dt>Préstamo</dt>
            <dd>{f.sol_codigo}</dd>
          </div>
          <div>
            <dt>Cuota</dt>
            <dd>
              {f.numero} de {f.plazo_meses} · vence {fechaCorta(f.vencimiento)}
            </dd>
          </div>
        </dl>

        <table>
          <tbody>
            <tr>
              <td>Mora cobrada</td>
              <td>{soles(f.mora_aplicada)}</td>
            </tr>
            <tr>
              <td>Abono a la cuota</td>
              <td>{soles(f.cuota_aplicada)}</td>
            </tr>
            <tr className="total">
              <td>TOTAL PAGADO</td>
              <td>{soles(f.monto)}</td>
            </tr>
            <tr>
              <td>Medio de pago</td>
              <td>
                {ETIQUETA_MEDIO[f.medio] ?? f.medio}
                {f.referencia ? ` · op. ${f.referencia}` : ""}
              </td>
            </tr>
            {f.medio === "efectivo" && f.efectivo_recibido !== null && (
              <>
                <tr>
                  <td>Efectivo recibido</td>
                  <td>{soles(f.efectivo_recibido)}</td>
                </tr>
                <tr>
                  <td>Vuelto entregado</td>
                  <td>
                    {soles(
                      (Math.round(Number(f.efectivo_recibido) * 100) - Math.round(Number(f.monto) * 100)) / 100,
                    )}
                  </td>
                </tr>
              </>
            )}
            <tr>
              <td>{cuotaCancelada ? "Estado de la cuota" : "Saldo pendiente de la cuota"}</td>
              <td>{cuotaCancelada ? "CANCELADA" : soles(saldoDespues)}</td>
            </tr>
            {mora && (
              <tr>
                <td colSpan={2} style={{ textAlign: "left" }}>
                  {mora.tipo === "detenida"
                    ? `Amortización: mora detenida hasta el ${fechaCorta(mora.hasta)}; se reanuda el ${fechaCorta(mora.reanuda)} al 1 % diario sobre ${soles(mora.saldo)}.`
                    : "La mora sigue corriendo al 1 % diario sobre el saldo de la cuota."}
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <div className="pie">
          <div>
            Atendido por {f.cajero}.<br />
            Constancia interna de pago; no reemplaza un comprobante electrónico de SUNAT.
          </div>
        </div>
      </div>

      <div className="acciones no-print" style={{ justifyContent: "center" }}>
        <ImprimirBtn />
        <Link className="btn sec" href={`/prestamos/${solicitudId}`}>
          Volver al préstamo
        </Link>
        <Link className="btn sec" href="/prestamos">
          Lista de préstamos
        </Link>
      </div>
    </>
  );
}