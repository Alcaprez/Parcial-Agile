import Link from "next/link";
import { redirect } from "next/navigation";
import ReintentarBtn from "@/components/ReintentarBtn";
import { query } from "@/lib/db";
import { describirDevolucion, estadoDevolucion, ETIQUETA_ESTADO, puedeAprobar } from "@/lib/devolucion";
import { fechaLima, soles } from "@/lib/formato";
import { usuarioActual } from "@/lib/session";
import ResolverYape from "./ResolverYape";
import DevolucionAcciones from "./DevolucionAcciones";

export const metadata = { title: "Yapes y devoluciones — ALGARROBO" };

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
  cobrador_id: number;
  cobrador: string;
  cobrador_rol: string;
  solicitado_por: number | null;
  solicitado_en: Date | null;
  solicitado_medio: "yape" | "transferencia" | "efectivo" | null;
  solicitado_nota: string | null;
  aprobado_en: Date | null;
  aprobador: string | null;
  rechazo_motivo: string | null;
  rechazador: string | null;
  devuelto_en: Date | null;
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
  solicitado_nota: string | null;
  devuelto_por: string | null;
  aprobador: string | null;
  pago_id: number | null;
  comprobante: string | null;
  solicitud_id: number | null;
  sol_codigo: string | null;
};

const CLIENTE = "CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END";

export default async function YapesPage() {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  const gestiona = user.rol === "administrador" || user.rol === "dueno";

  // Devoluciones: el cajero ve las de sus cobros; el administrador, las de su sucursal; el dueño, todas.
  const filtro =
    user.rol === "agente" ? "AND p.registrado_por = $1" : user.rol === "administrador" ? "AND p.agencia_id = $1" : "";
  const params = user.rol === "agente" ? [user.id] : user.rol === "administrador" ? [user.agenciaId] : [];

  let sinAsignar: SinAsignar[] = [];
  let excesos: Exceso[];
  let resueltos: Resuelto[] = [];
  try {
    [sinAsignar, excesos, resueltos] = await Promise.all([
      gestiona
        ? query<SinAsignar>(
            `SELECT id, monto, remitente, fecha_pago, recibido_en, motivo
               FROM avisos_yape WHERE estado = 'SIN_ASIGNAR' ORDER BY recibido_en DESC`,
          )
        : Promise.resolve([]),
      query<Exceso>(
        `SELECT ay.id, ay.monto, ay.exceso, ay.remitente, ay.recibido_en, p.id AS pago_id, p.comprobante,
                s.id AS solicitud_id, s.codigo AS sol_codigo, ${CLIENTE} AS cliente, ag.nombre AS agencia,
                p.agencia_id, p.registrado_por AS cobrador_id, uc.nombre AS cobrador, uc.rol AS cobrador_rol,
                ay.solicitado_por, ay.solicitado_en, ay.solicitado_medio, ay.solicitado_nota,
                ay.aprobado_en, ua.nombre AS aprobador, ay.rechazo_motivo, ur.nombre AS rechazador, ay.devuelto_en
           FROM avisos_yape ay
           JOIN pagos p ON p.id = ay.pago_id
           JOIN solicitudes s ON s.id = p.solicitud_id
           JOIN clientes c ON c.id = s.cliente_id
           JOIN agencias ag ON ag.id = p.agencia_id
           JOIN usuarios uc ON uc.id = p.registrado_por
           LEFT JOIN usuarios ua ON ua.id = ay.aprobado_por
           LEFT JOIN usuarios ur ON ur.id = ay.rechazado_por
          WHERE ay.exceso > 0 AND ay.devuelto_en IS NULL ${filtro}
          ORDER BY ay.recibido_en`,
        params,
      ),
      gestiona
        ? query<Resuelto>(
            `SELECT ay.id, ay.estado, ay.monto, ay.exceso, ay.remitente, ay.recibido_en, ay.motivo, ay.devuelto_en,
                    ay.devuelto_medio, ay.devuelto_referencia, ay.solicitado_nota, ud.nombre AS devuelto_por,
                    ua.nombre AS aprobador, p.id AS pago_id, p.comprobante, s.id AS solicitud_id, s.codigo AS sol_codigo
               FROM avisos_yape ay
               LEFT JOIN pagos p ON p.id = ay.pago_id
               LEFT JOIN solicitudes s ON s.id = p.solicitud_id
               LEFT JOIN usuarios ud ON ud.id = ay.devuelto_por
               LEFT JOIN usuarios ua ON ua.id = ay.aprobado_por
              WHERE ay.estado <> 'SIN_ASIGNAR'
              ORDER BY ay.recibido_en DESC LIMIT 15`,
          )
        : Promise.resolve([]),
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

  const porAprobar = excesos.filter(
    (e) =>
      estadoDevolucion(e) === "SOLICITADA" &&
      e.solicitado_por !== null &&
      puedeAprobar(user, { solicitado_por: e.solicitado_por, agencia_id: e.agencia_id }) === null,
  ).length;

  return (
    <>
      <h1>{gestiona ? "Yapes recibidos" : "Devoluciones de Yape"}</h1>
      <p className="sub">
        {gestiona
          ? "Cada Yape que avisa NotiPagos queda aquí. Los que coinciden con un cobro se aplican solos; los dudosos los aplica el administrador. Lo que llegó de más lo devuelve el cajero que cobró, con la aprobación del administrador."
          : "Cuando un cliente yapea de más, usted pide la devolución, el administrador la aprueba y recién entonces devuelve el dinero y lo registra aquí."}
      </p>

      {gestiona && (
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
      )}

      <div className="panel">
        <h2>
          Excesos por devolver ({excesos.length}){porAprobar > 0 && ` · ${porAprobar} esperan su aprobación`}
        </h2>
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
                  <th className="num">Devolver</th>
                  <th>Estado</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {excesos.map((e) => {
                  const estado = estadoDevolucion(e);
                  const esCajero = user.id === e.cobrador_id;
                  const apruebo =
                    estado === "SOLICITADA" &&
                    e.solicitado_por !== null &&
                    puedeAprobar(user, { solicitado_por: e.solicitado_por, agencia_id: e.agencia_id }) === null;
                  return (
                    <tr key={e.id}>
                      <td>{fechaLima(e.recibido_en)}</td>
                      <td>
                        {e.cliente}
                        <br />
                        <small>
                          {e.sol_codigo} · {e.agencia} · Yape de {e.remitente ?? "—"} por {soles(e.monto)}
                        </small>
                      </td>
                      <td>
                        <Link href={`/prestamos/${e.solicitud_id}/comprobante/${e.pago_id}`}>{e.comprobante}</Link>
                        <br />
                        <small>Cobró: {e.cobrador}</small>
                      </td>
                      <td className="num">
                        <strong>{soles(e.exceso)}</strong>
                      </td>
                      <td>
                        {ETIQUETA_ESTADO[estado]}
                        {e.solicitado_medio && (
                          <>
                            <br />
                            <small>
                              Por {describirDevolucion(e.solicitado_medio, null)}
                              {e.solicitado_nota && ` · ${e.solicitado_nota}`}
                            </small>
                          </>
                        )}
                        {estado === "APROBADA" && e.aprobador && (
                          <>
                            <br />
                            <small>Aprobó: {e.aprobador}</small>
                          </>
                        )}
                        {estado === "PENDIENTE" && e.rechazo_motivo && (
                          <>
                            <br />
                            <small className="error">
                              Rechazada por {e.rechazador ?? "—"}: {e.rechazo_motivo}
                            </small>
                          </>
                        )}
                      </td>
                      <td>
                        <DevolucionAcciones
                          avisoId={e.id}
                          monto={soles(e.exceso)}
                          estado={estado}
                          medio={e.solicitado_medio}
                          esCajero={esCajero}
                          apruebo={apruebo}
                          quienAprueba={e.cobrador_rol === "administrador" ? "el dueño" : "el administrador"}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {gestiona && (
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
                                  {r.devuelto_por && ` · lo devolvió ${r.devuelto_por}`}
                                  {r.aprobador && ` · aprobó ${r.aprobador}`}
                                  {r.solicitado_nota && ` · ${r.solicitado_nota}`}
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
      )}
    </>
  );
}
