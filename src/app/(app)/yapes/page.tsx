import Link from "next/link";
import { redirect } from "next/navigation";
import ReintentarBtn from "@/components/ReintentarBtn";
import { query } from "@/lib/db";
import { describirDevolucion } from "@/lib/devolucion";
import { fechaLima, soles } from "@/lib/formato";
import { usuarioActual } from "@/lib/session";
import ResolverYape from "./ResolverYape";
import DevueltoBtn from "./DevueltoBtn";

export const metadata = { title: "Yapes recibidos — ALGARROBO" };

type SinAsignar = {
  id: number;
  monto: string;
  remitente: string | null;
  fecha_pago: Date | null;
  recibido_en: Date;
  motivo: string | null;
};

type Exceso = {
  id: number;
  monto: string;
  exceso: string;
  remitente: string | null;
  recibido_en: Date;
  pago_id: number;
  comprobante: string;
  solicitud_id: number;
  sol_codigo: string;
  cliente: string;
  agencia: string;
  agencia_id: number;
};

type Resuelto = {
  id: number;
  estado: "APLICADO" | "DESCARTADO";
  monto: string;
  exceso: string;
  remitente: string | null;
  recibido_en: Date;
  motivo: string | null;
  devuelto_en: Date | null;
  devuelto_medio: string | null;
  devuelto_referencia: string | null;
  devuelto_nota: string | null;
  devuelto_por: string | null;
  pago_id: number | null;
  comprobante: string | null;
  solicitud_id: number | null;
  sol_codigo: string | null;
};

const CLIENTE = "CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END";

export default async function YapesPage() {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (user.rol !== "administrador" && user.rol !== "dueno") redirect("/prestamos");

  // El administrador ve los excesos de su sucursal; el dueño, los de todas.
  const filtroAgencia = user.rol === "dueno" ? "" : "AND p.agencia_id = $1";
  const params = user.rol === "dueno" ? [] : [user.agenciaId];

  let sinAsignar: SinAsignar[];
  let excesos: Exceso[];
  let resueltos: Resuelto[];
  try {
    [sinAsignar, excesos, resueltos] = await Promise.all([
      query<SinAsignar>(
        `SELECT id, monto, remitente, fecha_pago, recibido_en, motivo
           FROM avisos_yape WHERE estado = 'SIN_ASIGNAR' ORDER BY recibido_en DESC`,
      ),
      query<Exceso>(
        `SELECT ay.id, ay.monto, ay.exceso, ay.remitente, ay.recibido_en, p.id AS pago_id, p.comprobante,
                s.id AS solicitud_id, s.codigo AS sol_codigo, ${CLIENTE} AS cliente, ag.nombre AS agencia, p.agencia_id
           FROM avisos_yape ay
           JOIN pagos p ON p.id = ay.pago_id
           JOIN solicitudes s ON s.id = p.solicitud_id
           JOIN clientes c ON c.id = s.cliente_id
           JOIN agencias ag ON ag.id = p.agencia_id
          WHERE ay.exceso > 0 AND ay.devuelto_en IS NULL ${filtroAgencia}
          ORDER BY ay.recibido_en`,
        params,
      ),
      query<Resuelto>(
        `SELECT ay.id, ay.estado, ay.monto, ay.exceso, ay.remitente, ay.recibido_en, ay.motivo, ay.devuelto_en,
                ay.devuelto_medio, ay.devuelto_referencia, ay.devuelto_nota, ud.nombre AS devuelto_por,
                p.id AS pago_id, p.comprobante, s.id AS solicitud_id, s.codigo AS sol_codigo
           FROM avisos_yape ay
           LEFT JOIN pagos p ON p.id = ay.pago_id
           LEFT JOIN solicitudes s ON s.id = p.solicitud_id
           LEFT JOIN usuarios ud ON ud.id = ay.devuelto_por
          WHERE ay.estado <> 'SIN_ASIGNAR'
          ORDER BY ay.recibido_en DESC LIMIT 15`,
      ),
    ]);
  } catch (err) {
    console.error("yapes:", err);
    return (
      <div className="panel">
        <div className="aviso err" role="alert">
          No se pudieron cargar los Yapes. Intente nuevamente.
        </div>
        <ReintentarBtn />
      </div>
    );
  }

  return (
    <>
      <h1>Yapes recibidos</h1>
      <p className="sub">
        Cada Yape que avisa NotiPagos queda aquí. Los que coinciden con un cobro se aplican solos; los dudosos
        esperan a que el administrador los aplique y lo que llegó de más se devuelve al cliente.
      </p>

      <div className="panel">
        <h2>Sin asignar ({sinAsignar.length})</h2>
        {sinAsignar.length === 0 ? (
          <p className="sub" style={{ margin: 0 }}>No hay Yapes pendientes de asignar.</p>
        ) : (
          <div className="tabla-wrap">
            <table className="tabla tabla-compacta">
              <thead>
                <tr>
                  <th>Recibido</th>
                  <th>De</th>
                  <th className="num">Monto</th>
                  <th>Por qué no se aplicó</th>
                  <th>Resolver</th>
                </tr>
              </thead>
              <tbody>
                {sinAsignar.map((a) => (
                  <tr key={a.id}>
                    <td>{fechaLima(a.fecha_pago ?? a.recibido_en)}</td>
                    <td>{a.remitente ?? "—"}</td>
                    <td className="num">{soles(a.monto)}</td>
                    <td>{a.motivo ?? "—"}</td>
                    <td>
                      <ResolverYape avisoId={a.id} puedeAplicar={user.rol === "administrador"} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel">
        <h2>Excesos por devolver ({excesos.length})</h2>
        {excesos.length === 0 ? (
          <p className="sub" style={{ margin: 0 }}>No hay montos pendientes de devolver.</p>
        ) : (
          <div className="tabla-wrap">
            <table className="tabla tabla-compacta">
              <thead>
                <tr>
                  <th>Recibido</th>
                  <th>Cliente</th>
                  <th>Comprobante</th>
                  <th className="num">Yape</th>
                  <th className="num">Devolver</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {excesos.map((e) => (
                  <tr key={e.id}>
                    <td>{fechaLima(e.recibido_en)}</td>
                    <td>
                      {e.cliente}
                      <br />
                      <small>
                        {e.sol_codigo} · {e.agencia} · Yape de {e.remitente ?? "—"}
                      </small>
                    </td>
                    <td>
                      <Link href={`/prestamos/${e.solicitud_id}/comprobante/${e.pago_id}`}>{e.comprobante}</Link>
                    </td>
                    <td className="num">{soles(e.monto)}</td>
                    <td className="num">
                      <strong>{soles(e.exceso)}</strong>
                    </td>
                    <td>
                      <DevueltoBtn
                        avisoId={e.id}
                        monto={soles(e.exceso)}
                        puedeEfectivo={user.rol === "administrador" && user.agenciaId === e.agencia_id}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel">
        <h2>Últimos resueltos</h2>
        {resueltos.length === 0 ? (
          <p className="sub" style={{ margin: 0 }}>Todavía no hay Yapes resueltos.</p>
        ) : (
          <div className="tabla-wrap">
            <table className="tabla tabla-compacta">
              <thead>
                <tr>
                  <th>Recibido</th>
                  <th>De</th>
                  <th className="num">Monto</th>
                  <th>Resultado</th>
                </tr>
              </thead>
              <tbody>
                {resueltos.map((r) => (
                  <tr key={r.id}>
                    <td>{fechaLima(r.recibido_en)}</td>
                    <td>{r.remitente ?? "—"}</td>
                    <td className="num">{soles(r.monto)}</td>
                    <td>
                      {r.estado === "APLICADO" && r.pago_id && r.solicitud_id ? (
                        <>
                          Aplicado a {r.sol_codigo} ·{" "}
                          <Link href={`/prestamos/${r.solicitud_id}/comprobante/${r.pago_id}`}>{r.comprobante}</Link>
                          {Number(r.exceso) > 0 &&
                            ` · exceso ${soles(r.exceso)} ${r.devuelto_en ? "devuelto" : "por devolver"}`}
                          {r.devuelto_en && (
                            <>
                              <br />
                              <small>
                                Devuelto {fechaLima(r.devuelto_en)}
                                {r.devuelto_medio && ` por ${describirDevolucion(r.devuelto_medio, r.devuelto_referencia)}`}
                                {r.devuelto_por && ` · ${r.devuelto_por}`}
                                {r.devuelto_nota && ` · ${r.devuelto_nota}`}
                              </small>
                            </>
                          )}
                          {r.motivo && (
                            <>
                              <br />
                              <small>{r.motivo}</small>
                            </>
                          )}
                        </>
                      ) : (
                        <>Descartado: {r.motivo ?? "—"}</>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
