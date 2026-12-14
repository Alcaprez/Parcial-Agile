import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import ReintentarBtn from "@/components/ReintentarBtn";
import { cargarComprobante, type ComprobanteCargado } from "@/lib/comprobante";
import { LogoMark } from "@/components/Logo";
import { EMISOR, filasPago, NOTA_LEGAL, reciboBoleta } from "@/lib/comprobanteVista";
import { qrSvg } from "@/lib/qr";
import { puedeEnviarComprobante } from "@/lib/correoComprobante";
import { fechaLima } from "@/lib/formato";
import { usuarioActual } from "@/lib/session";
import EnviarCorreoBtn from "./EnviarCorreoBtn";
import ImprimirBtn from "./ImprimirBtn";

export const metadata = { title: "Recibo de pago — ALGARROBO" };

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
  const r = reciboBoleta(d);

  return (
    <>
      <div className="comprobante boleta" id="comprobante">
        <header>
          <div className="emisor">
            <LogoMark size={44} />
            <div>
              <h1>{EMISOR.nombre}</h1>
              <div>{EMISOR.giro}</div>
              <div>{r.sucursal}</div>
            </div>
          </div>
          <div className="caja-num">
            <div className="tit">{r.titulo}</div>
            <div className="cod">{r.numero}</div>
          </div>
        </header>

        <dl className="datos-boleta">
          {r.datos.map((x) => (
            <div key={x.etiqueta}>
              <dt>{x.etiqueta}</dt>
              <dd>{x.valor}</dd>
            </div>
          ))}
        </dl>

        <table className="items">
          <thead>
            <tr>
              <th>Cant.</th>
              <th>Descripción</th>
              <th>Importe</th>
            </tr>
          </thead>
          <tbody>
            {r.items.map((it, i) => (
              <tr key={i}>
                <td>{it.cantidad}</td>
                <td>{it.descripcion}</td>
                <td>{it.importe}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="totales-boleta">
          <div className="letras">{r.enLetras}</div>
          <table>
            <tbody>
              {r.totales.map((t) => (
                <tr key={t.etiqueta}>
                  <td>{t.etiqueta}</td>
                  <td>{t.valor}</td>
                </tr>
              ))}
              <tr className="total">
                <td>IMPORTE TOTAL</td>
                <td>{r.total}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <table className="pago">
          <tbody>
            {filasPago(d).map((fila, i) =>
              fila.tipo === "nota" ? (
                <tr key={i}>
                  <td colSpan={2} style={{ textAlign: "left" }}>
                    {fila.texto}
                  </td>
                </tr>
              ) : (
                <tr key={i}>
                  <td>{fila.etiqueta}</td>
                  <td>{fila.valor}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>

        <div className="pie">
          {/* El SVG solo contiene la geometría del QR (números), no texto del usuario. */}
          <div className="qr" dangerouslySetInnerHTML={{ __html: qrSvg(r.qr) }} />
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
