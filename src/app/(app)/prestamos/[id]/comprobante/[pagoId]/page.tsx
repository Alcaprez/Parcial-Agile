import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import ReintentarBtn from "@/components/ReintentarBtn";
import { cargarComprobante, type ComprobanteCargado } from "@/lib/comprobante";
import { encabezado, filasComprobante, NOTA_LEGAL } from "@/lib/comprobanteVista";
import { puedeEnviarComprobante } from "@/lib/correoComprobante";
import { fechaLima } from "@/lib/formato";
import { usuarioActual } from "@/lib/session";
import EnviarCorreoBtn from "./EnviarCorreoBtn";
import ImprimirBtn from "./ImprimirBtn";

export const metadata = { title: "Comprobante de pago — ALGARROBO" };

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

  let c: ComprobanteCargado | null;
  try {
    c = await cargarComprobante(solicitudId, pagoId);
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
  if (!c) notFound();

  const d = c.datos;
  const cab = encabezado(d);

  return (
    <>
      <div className="comprobante" id="comprobante">
        <header>
          <div>
            <h1>ALGARROBO</h1>
            <div className="ayuda" style={{ color: "var(--muted)" }}>
              {cab.sucursal}
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="cod">{d.comprobante}</div>
            <div style={{ fontSize: 13 }}>{cab.fecha}</div>
          </div>
        </header>

        <dl className="detalle">
          {cab.detalle.map((x) => (
            <div key={x.etiqueta}>
              <dt>{x.etiqueta}</dt>
              <dd>{x.valor}</dd>
            </div>
          ))}
        </dl>

        <table>
          <tbody>
            {filasComprobante(d).map((fila, i) =>
              fila.tipo === "nota" ? (
                <tr key={i}>
                  <td colSpan={2} style={{ textAlign: "left" }}>
                    {fila.texto}
                  </td>
                </tr>
              ) : (
                <tr key={i} className={fila.tipo === "total" ? "total" : undefined}>
                  <td>{fila.etiqueta}</td>
                  <td>{fila.valor}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>

        <div className="pie">
          <div>
            Atendido por {d.cajero}.<br />
            {NOTA_LEGAL}
          </div>
        </div>
      </div>

      <div className="acciones no-print" style={{ justifyContent: "center" }}>
        <ImprimirBtn />
        {puedeEnviarComprobante(user, c.agenciaId) && (
          <EnviarCorreoBtn
            solicitudId={solicitudId}
            pagoId={pagoId}
            correo={c.correoCliente}
            enviadoA={c.enviadoA}
            enviadoEn={c.enviadoEn ? fechaLima(c.enviadoEn) : null}
          />
        )}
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
