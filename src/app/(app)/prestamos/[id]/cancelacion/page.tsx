import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import ReintentarBtn from "@/components/ReintentarBtn";
import { query } from "@/lib/db";
import { NOTA_LEGAL } from "@/lib/comprobanteVista";
import { fechaLima, soles } from "@/lib/formato";
import { usuarioActual } from "@/lib/session";
import ImprimirBtn from "../comprobante/[pagoId]/ImprimirBtn";

export const metadata = { title: "Cancelación del préstamo — ALGARROBO" };

type Fila = {
  id: number;
  comprobante: string;
  numero: number;
  monto: string;
  igv: string;
  mora_aplicada: string;
  cuota_aplicada: string;
  pagado_en: Date;
  cajero: string;
};

type Cabecera = {
  codigo: string;
  agencia: string;
  cliente: string;
  tipo_doc: string;
  documento: string;
  plazo: number;
  pendientes: number;
};

/**
 * Resumen de "Pagar todo el préstamo" (todas las cuotas o las que se eligieron): una línea por
 * comprobante de cuota y el total cobrado.
 */
export default async function CancelacionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ pagos?: string; recibido?: string }>;
}) {
  const user = await usuarioActual();
  if (!user) redirect("/login");

  const { id: idP } = await params;
  const sp = await searchParams;
  const solicitudId = Number(idP);
  if (!Number.isInteger(solicitudId) || solicitudId <= 0) notFound();
  const ids = String(sp.pagos ?? "")
    .split(",")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, 120);
  if (ids.length === 0) notFound();

  let cab: Cabecera | undefined;
  let filas: Fila[];
  try {
    [cab] = await query<Cabecera>(
      `SELECT s.codigo, ag.nombre AS agencia, s.plazo_meses AS plazo,
              CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END AS cliente,
              CASE WHEN c.tipo = 'persona' THEN 'DNI' ELSE 'RUC' END AS tipo_doc,
              COALESCE(c.dni, c.ruc) AS documento,
              (SELECT count(*)::int FROM cuotas cu WHERE cu.solicitud_id = s.id AND cu.estado <> 'Pagada') AS pendientes
         FROM solicitudes s
         JOIN clientes c ON c.id = s.cliente_id
         JOIN agencias ag ON ag.id = s.agencia_id
        WHERE s.id = $1`,
      [solicitudId],
    );
    // Solo pagos de este préstamo: no se puede armar un resumen con pagos ajenos cambiando la URL.
    filas = await query<Fila>(
      `SELECT p.id, p.comprobante, cu.numero, p.monto, p.igv, p.mora_aplicada, p.cuota_aplicada, p.pagado_en,
              u.nombre AS cajero
         FROM pagos p
         JOIN cuotas cu ON cu.id = p.cuota_id
         JOIN usuarios u ON u.id = p.registrado_por
        WHERE p.solicitud_id = $1 AND p.id = ANY($2::int[])
        ORDER BY cu.numero, p.id`,
      [solicitudId, ids],
    );
  } catch (err) {
    console.error("cancelación:", err);
    return (
      <div className="panel">
        <div className="aviso err" role="alert">
          No se pudo cargar el resumen. Intente nuevamente.
        </div>
        <ReintentarBtn />
      </div>
    );
  }
  if (!cab || filas.length === 0) notFound();

  const centimos = (v: string) => Math.round(Number(v) * 100);
  const aplicadoC = filas.reduce((a, f) => a + centimos(f.monto), 0);
  const igvC = filas.reduce((a, f) => a + centimos(f.igv), 0);
  // Lo que pagó el cliente: lo aplicado a la deuda más el IGV (18 %) de cada cuota.
  const totalC = aplicadoC + igvC;
  const moraC = filas.reduce((a, f) => a + centimos(f.mora_aplicada), 0);
  const recibidoC = sp.recibido && /^\d{1,7}(\.\d{1,2})?$/.test(sp.recibido) ? centimos(sp.recibido) : null;
  const cancelado = cab.pendientes === 0;

  return (
    <>
      <div className="comprobante" id="comprobante">
        <header>
          <div>
            <h1>ALGARROBO</h1>
            <div className="ayuda" style={{ color: "var(--muted)" }}>
              {cancelado
                ? "Cancelación del préstamo"
                : `Pago de ${filas.length === 1 ? "1 cuota" : `${filas.length} cuotas`}`}{" "}
              · Sucursal {cab.agencia}
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="cod">{cab.codigo}</div>
            <div style={{ fontSize: 13 }}>{fechaLima(filas[filas.length - 1].pagado_en)}</div>
          </div>
        </header>

        <dl className="detalle">
          <div>
            <dt>Cliente</dt>
            <dd>{cab.cliente}</dd>
          </div>
          <div>
            <dt>{cab.tipo_doc}</dt>
            <dd>{cab.documento}</dd>
          </div>
          <div>
            <dt>Préstamo</dt>
            <dd>
              {cab.codigo} · {cab.plazo} cuotas
            </dd>
          </div>
        </dl>

        <table>
          <thead>
            <tr>
              <th style={{ textAlign: "left" }}>Comprobante · cuota</th>
              <th>Mora</th>
              <th>A la cuota</th>
              <th>IGV (18 %)</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.id}>
                <td style={{ textAlign: "left" }}>
                  <Link href={`/prestamos/${solicitudId}/comprobante/${f.id}`}>
                    {f.comprobante}
                  </Link>{" "}
                  · cuota {f.numero}
                </td>
                <td>{Number(f.mora_aplicada) > 0 ? soles(f.mora_aplicada) : "—"}</td>
                <td>{soles(f.cuota_aplicada)}</td>
                <td>{soles(f.igv)}</td>
                <td>{soles((centimos(f.monto) + centimos(f.igv)) / 100)}</td>
              </tr>
            ))}
            <tr className="total">
              <td style={{ textAlign: "left" }}>TOTAL PAGADO (efectivo)</td>
              <td>{moraC > 0 ? soles(moraC / 100) : "—"}</td>
              <td>{soles((aplicadoC - moraC) / 100)}</td>
              <td>{soles(igvC / 100)}</td>
              <td>{soles(totalC / 100)}</td>
            </tr>
            {recibidoC !== null && recibidoC >= totalC && (
              <tr>
                <td style={{ textAlign: "left" }} colSpan={4}>
                  Efectivo recibido · vuelto
                </td>
                <td>
                  {soles(recibidoC / 100)} · {soles((recibidoC - totalC) / 100)}
                </td>
              </tr>
            )}
            <tr>
              <td style={{ textAlign: "left" }} colSpan={4}>
                Estado del préstamo
              </td>
              <td>
                <strong>
                  {cancelado
                    ? "CANCELADO"
                    : cab.pendientes === 1
                      ? "Queda 1 cuota"
                      : `Quedan ${cab.pendientes} cuotas`}
                </strong>
              </td>
            </tr>
          </tbody>
        </table>

        <div className="pie">
          <div>
            Atendido por {filas[filas.length - 1].cajero}. Cada cuota tiene su propio comprobante, que se envía al correo
            del cliente si tiene uno registrado.
            <br />
            {NOTA_LEGAL}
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
