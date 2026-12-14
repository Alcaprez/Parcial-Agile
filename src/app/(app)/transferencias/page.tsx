import Link from "next/link";
import { redirect } from "next/navigation";
import ReintentarBtn from "@/components/ReintentarBtn";
import { query } from "@/lib/db";
import { fechaLima, soles } from "@/lib/formato";
import { usuarioActual } from "@/lib/session";
import ResolverYape from "../yapes/ResolverYape";

export const metadata = { title: "Transferencias — ALGARROBO" };

type PorVerificar = {
  id: number;
  referencia: string;
  monto: string;
  banco: string | null;
  fecha_texto: string | null;
  reenviada_por: string | null;
  recibida_en: string;
  sol_codigo: string | null;
  cobro_monto: string | null;
};

type Resuelta = {
  id: number;
  estado: "APROBADA" | "RECHAZADA";
  referencia: string;
  monto: string;
  motivo: string | null;
  resuelta_en: string;
  resolvio: string | null;
  pago_id: number | null;
  comprobante: string | null;
  solicitud_id: number | null;
};

export default async function TransferenciasPage() {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (user.rol === "agente") redirect("/prestamos");

  let pendientes: PorVerificar[];
  let resueltas: Resuelta[];
  try {
    [pendientes, resueltas] = await Promise.all([
      query<PorVerificar>(
        `SELECT ct.id, ct.referencia, ct.monto, ct.banco, ct.fecha_texto, ct.reenviada_por, ct.recibida_en,
                s.codigo AS sol_codigo, (ip.monto + ip.igv) AS cobro_monto
           FROM constancias_transferencia ct
           LEFT JOIN intenciones_pago ip ON ip.id = ct.intencion_id AND ip.estado = 'PENDIENTE'
           LEFT JOIN solicitudes s ON s.id = ip.solicitud_id
          WHERE ct.estado = 'POR_VERIFICAR'
          ORDER BY ct.recibida_en`,
      ),
      query<Resuelta>(
        `SELECT ct.id, ct.estado, ct.referencia, ct.monto, ct.motivo, ct.resuelta_en, u.nombre AS resolvio,
                p.id AS pago_id, p.comprobante, p.solicitud_id
           FROM constancias_transferencia ct
           LEFT JOIN usuarios u ON u.id = ct.resuelta_por
           LEFT JOIN pagos p ON p.id = ct.pago_id
          WHERE ct.estado <> 'POR_VERIFICAR'
          ORDER BY ct.resuelta_en DESC LIMIT 15`,
      ),
    ]);
  } catch (err) {
    console.error("transferencias:", err);
    return (
      <div className="panel">
        <div className="aviso err" role="alert">
          No se pudieron cargar las transferencias. Intente nuevamente.
        </div>
        <ReintentarBtn />
      </div>
    );
  }

  return (
    <>
      <h1>Transferencias por verificar</h1>
      <p className="sub">
        El cliente transfiere y reenvía su constancia al correo de pagos; aquí aparece sola. Una constancia
        reenviada se puede falsificar: compruebe en la app de su banco que el abono llegó (monto y N.º de
        operación) y recién entonces apruébela. Al aprobar se registra el pago y se envía el comprobante.
      </p>

      <div className="panel">
        <h2>Por verificar ({pendientes.length})</h2>
        {pendientes.length === 0 ? (
          <p className="sub" style={{ margin: 0 }}>No hay constancias pendientes.</p>
        ) : (
          <div className="tabla-wrap">
            <table className="tabla tabla-compacta">
              <thead>
                <tr>
                  <th>Recibida</th>
                  <th>Banco y operación</th>
                  <th>Fecha en la constancia</th>
                  <th>Reenviada por</th>
                  <th className="num">Monto</th>
                  <th>Préstamo</th>
                </tr>
              </thead>
              <tbody>
                {pendientes.map((c) => (
                  <tr key={c.id}>
                    <td>{fechaLima(c.recibida_en)}</td>
                    <td>{c.referencia}</td>
                    <td>{c.fecha_texto ?? "—"}</td>
                    <td>{c.reenviada_por ?? "—"}</td>
                    <td className="num">{soles(c.monto)}</td>
                    <td>
                      {c.sol_codigo && (
                        <small className="ayuda" style={{ display: "block", marginBottom: 4 }}>
                          Coincide con un cobro pendiente de {c.sol_codigo} por {soles(c.cobro_monto ?? c.monto)} (IGV incluido).
                        </small>
                      )}
                      <ResolverYape
                        avisoId={c.id}
                        tipo="constancia"
                        puedeAplicar={user.rol === "administrador"}
                        codigoInicial={c.sol_codigo ?? ""}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {resueltas.length > 0 && (
        <div className="panel">
          <h2>Últimas resueltas</h2>
          <div className="tabla-wrap">
            <table className="tabla tabla-compacta">
              <thead>
                <tr>
                  <th>Resuelta</th>
                  <th>Operación</th>
                  <th className="num">Monto</th>
                  <th>Resultado</th>
                  <th>Por</th>
                </tr>
              </thead>
              <tbody>
                {resueltas.map((c) => (
                  <tr key={c.id}>
                    <td>{fechaLima(c.resuelta_en)}</td>
                    <td>{c.referencia}</td>
                    <td className="num">{soles(c.monto)}</td>
                    <td>
                      {c.estado === "APROBADA" && c.pago_id && c.solicitud_id ? (
                        <Link href={`/prestamos/${c.solicitud_id}/comprobante/${c.pago_id}`}>Aprobada · {c.comprobante}</Link>
                      ) : (
                        <>Rechazada: {c.motivo}</>
                      )}
                    </td>
                    <td>{c.resolvio ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
