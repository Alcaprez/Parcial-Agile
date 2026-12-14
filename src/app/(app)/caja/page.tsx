import Link from "next/link";
import { redirect } from "next/navigation";
import ReintentarBtn from "@/components/ReintentarBtn";
import { query } from "@/lib/db";
import { etiquetaDiferencia, puedeRevisar } from "@/lib/caja";
import { fechaCorta } from "@/lib/etiquetasCobranza";
import { fechaLima, soles } from "@/lib/formato";
import { usuarioActual } from "@/lib/session";
import CierreForm from "./CierreForm";
import RevisarBtn from "./RevisarBtn";

export const metadata = { title: "Caja del día — ALGARROBO" };

type Cobro = {
  id: number;
  comprobante: string;
  monto: string;
  pagado_en: Date;
  solicitud_id: number;
  sol_codigo: string;
  cliente: string;
};

/** Exceso de un Yape devuelto en efectivo desde esta caja: sale dinero, se resta. */
type DevolucionCaja = {
  id: number;
  exceso: string;
  devuelto_en: Date;
  pago_id: number;
  comprobante: string;
  solicitud_id: number;
  sol_codigo: string;
  cliente: string;
};

type Cierre = {
  id: number;
  usuario_id: number;
  agencia_id: number;
  usuario: string;
  agencia: string;
  fecha: string;
  cobros: number;
  esperado: string;
  contado: string;
  observacion: string | null;
  cerrado_en: Date;
  revisor: string | null;
  revisado_en: Date | null;
};

type SinCerrar = { usuario: string; agencia: string; fecha: string; cobros: number; total: string };

const CIERRE_SQL = `
  SELECT cc.id, cc.usuario_id, cc.agencia_id, u.nombre AS usuario, ag.nombre AS agencia,
         to_char(cc.fecha, 'YYYY-MM-DD') AS fecha, cc.cobros, cc.esperado, cc.contado, cc.observacion,
         cc.cerrado_en, r.nombre AS revisor, cc.revisado_en
    FROM cierres_caja cc
    JOIN usuarios u ON u.id = cc.usuario_id
    JOIN agencias ag ON ag.id = cc.agencia_id
    LEFT JOIN usuarios r ON r.id = cc.revisado_por`;

function Diferencia({ esperado, contado }: { esperado: string; contado: string }) {
  const dif = (Math.round(Number(contado) * 100) - Math.round(Number(esperado) * 100)) / 100;
  const et = etiquetaDiferencia(dif);
  return (
    <span style={{ color: et === "Cuadra" ? "var(--ok)" : "var(--err)", fontWeight: 600 }}>
      {et}
      {dif !== 0 ? ` ${soles(Math.abs(dif))}` : ""}
    </span>
  );
}

export default async function CajaPage({
  searchParams,
}: {
  searchParams: Promise<{ cerrada?: string; revisado?: string }>;
}) {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  const sp = await searchParams;

  const tieneCaja = (user.rol === "agente" || user.rol === "administrador") && user.agenciaId !== null;
  const revisa = user.rol === "dueno" || user.rol === "administrador";
  // Alcance de la revisión: el administrador ve su sucursal; el dueño, todas.
  const filtroAgencia = user.rol === "dueno" ? null : user.agenciaId;

  let hoy = "";
  let cobros: Cobro[] = [];
  let devoluciones: DevolucionCaja[] = [];
  let miCierre: Cierre | undefined;
  let cierres: Cierre[] = [];
  let sinCerrar: SinCerrar[] = [];
  try {
    hoy = (
      await query<{ hoy: string }>("SELECT to_char((now() AT TIME ZONE 'America/Lima')::date, 'YYYY-MM-DD') AS hoy")
    )[0].hoy;

    if (tieneCaja) {
      cobros = await query<Cobro>(
        // En caja entra lo que pagó el cliente: el monto aplicado a la deuda más su IGV (18 %).
        `SELECT p.id, p.comprobante, (p.monto + p.igv) AS monto, p.pagado_en, s.id AS solicitud_id, s.codigo AS sol_codigo,
                CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END AS cliente
           FROM pagos p
           JOIN solicitudes s ON s.id = p.solicitud_id
           JOIN clientes c ON c.id = s.cliente_id
          WHERE p.registrado_por = $1 AND p.medio = 'efectivo' AND p.fecha_pago = $2::date
          ORDER BY p.id`,
        [user.id, hoy],
      );
      devoluciones = await query<DevolucionCaja>(
        `SELECT ay.id, ay.exceso, ay.devuelto_en, p.id AS pago_id, p.comprobante, s.id AS solicitud_id,
                s.codigo AS sol_codigo,
                CASE WHEN c.tipo = 'persona' THEN c.apellidos || ' ' || c.nombres ELSE c.razon_social END AS cliente
           FROM avisos_yape ay
           JOIN pagos p ON p.id = ay.pago_id
           JOIN solicitudes s ON s.id = p.solicitud_id
           JOIN clientes c ON c.id = s.cliente_id
          WHERE ay.devuelto_por = $1 AND ay.devuelto_medio = 'efectivo' AND ay.devuelto_fecha = $2::date
          ORDER BY ay.devuelto_en`,
        [user.id, hoy],
      );
      miCierre = (await query<Cierre>(`${CIERRE_SQL} WHERE cc.usuario_id = $1 AND cc.fecha = $2::date`, [user.id, hoy]))[0];
    }

    if (revisa) {
      cierres = await query<Cierre>(
        `${CIERRE_SQL}
          WHERE ($1::int IS NULL OR cc.agencia_id = $1) AND cc.fecha >= $2::date - 30
          ORDER BY (cc.revisado_en IS NULL) DESC, cc.fecha DESC, cc.id DESC
          LIMIT 100`,
        [filtroAgencia, hoy],
      );
      // Días anteriores con cobros en efectivo y sin cierre: dinero que nadie cuadró.
      sinCerrar = await query<SinCerrar>(
        `SELECT u.nombre AS usuario, ag.nombre AS agencia, to_char(p.fecha_pago, 'YYYY-MM-DD') AS fecha,
                count(*)::int AS cobros, sum(p.monto + p.igv) AS total
           FROM pagos p
           JOIN usuarios u ON u.id = p.registrado_por
           JOIN agencias ag ON ag.id = p.agencia_id
          WHERE p.medio = 'efectivo' AND ($1::int IS NULL OR p.agencia_id = $1)
            AND p.fecha_pago >= $2::date - 7 AND p.fecha_pago < $2::date
            AND NOT EXISTS (SELECT 1 FROM cierres_caja cc WHERE cc.usuario_id = p.registrado_por AND cc.fecha = p.fecha_pago)
          GROUP BY u.nombre, ag.nombre, p.fecha_pago
          ORDER BY p.fecha_pago DESC, u.nombre`,
        [filtroAgencia, hoy],
      );
    }
  } catch (err) {
    console.error("caja:", err);
    return (
      <div className="panel">
        <div className="aviso err" role="alert">
          No se pudo cargar la caja. Intente nuevamente.
        </div>
        <ReintentarBtn />
      </div>
    );
  }

  const esperado =
    (cobros.reduce((a, c) => a + Math.round(Number(c.monto) * 100), 0) -
      devoluciones.reduce((a, d) => a + Math.round(Number(d.exceso) * 100), 0)) /
    100;

  return (
    <>
      <h1>Caja del día</h1>
      <p className="sub">
        {user.agencia ? `Sucursal ${user.agencia}` : "Todas las sucursales"} · hoy es {fechaCorta(hoy)}
      </p>

      {sp.cerrada && (
        <div className="aviso ok" role="status">
          Caja cerrada. Desde ahora no puede registrar más cobros en efectivo hoy.
        </div>
      )}
      {sp.revisado && (
        <div className="aviso ok" role="status">
          Cierre marcado como revisado.
        </div>
      )}

      {tieneCaja && (
        <div className="panel">
          <h2>Mis cobros en efectivo de hoy</h2>
          {cobros.length === 0 && devoluciones.length === 0 ? (
            <p className="sub" style={{ margin: "0 0 12px" }}>Hoy no registró cobros en efectivo.</p>
          ) : (
            <div className="tabla-wrap" style={{ marginBottom: 16 }}>
              <table className="tabla tabla-compacta">
                <thead>
                  <tr>
                    <th>Hora</th>
                    <th>Comprobante</th>
                    <th>Préstamo</th>
                    <th>Cliente</th>
                    <th className="num">Cobrado (con IGV)</th>
                  </tr>
                </thead>
                <tbody>
                  {cobros.map((c) => (
                    <tr key={c.id}>
                      <td>{fechaLima(c.pagado_en).split(" ").slice(1).join(" ")}</td>
                      <td>
                        <Link href={`/prestamos/${c.solicitud_id}/comprobante/${c.id}`}>{c.comprobante}</Link>
                      </td>
                      <td>{c.sol_codigo}</td>
                      <td>{c.cliente}</td>
                      <td className="num">{soles(c.monto)}</td>
                    </tr>
                  ))}
                  {devoluciones.map((d) => (
                    <tr key={`dev-${d.id}`}>
                      <td>{fechaLima(d.devuelto_en).split(" ").slice(1).join(" ")}</td>
                      <td>
                        Devolución de exceso de Yape ·{" "}
                        <Link href={`/prestamos/${d.solicitud_id}/comprobante/${d.pago_id}`}>{d.comprobante}</Link>
                      </td>
                      <td>{d.sol_codigo}</td>
                      <td>{d.cliente}</td>
                      <td className="num" style={{ color: "var(--err)" }}>
                        − {soles(d.exceso)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4}>
                      <strong>
                        Total que debe haber en caja ({cobros.length} cobros
                        {devoluciones.length > 0 && `, ${devoluciones.length} devoluciones`})
                      </strong>
                    </td>
                    <td className="num">
                      <strong>{soles(esperado)}</strong>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {miCierre ? (
            <dl className="detalle">
              <div>
                <dt>Registrado</dt>
                <dd>{soles(miCierre.esperado)}</dd>
              </div>
              <div>
                <dt>Contado</dt>
                <dd>{soles(miCierre.contado)}</dd>
              </div>
              <div>
                <dt>Resultado</dt>
                <dd>
                  <Diferencia esperado={miCierre.esperado} contado={miCierre.contado} />
                </dd>
              </div>
              <div>
                <dt>Cerrada</dt>
                <dd>
                  {fechaLima(miCierre.cerrado_en)}
                  {miCierre.revisado_en ? ` · revisada por ${miCierre.revisor}` : " · pendiente de revisión"}
                </dd>
              </div>
              {miCierre.observacion && (
                <div>
                  <dt>Observación</dt>
                  <dd>{miCierre.observacion}</dd>
                </div>
              )}
            </dl>
          ) : (
            <CierreForm esperado={esperado} />
          )}
        </div>
      )}

      {revisa && (
        <>
          {sinCerrar.length > 0 && (
            <div className="aviso warn" role="status">
              <strong>Cajas sin cerrar (últimos 7 días):</strong>{" "}
              {sinCerrar
                .map((s) => `${s.usuario} (${s.agencia}) el ${fechaCorta(s.fecha)}: ${s.cobros} cobros, ${soles(s.total)}`)
                .join(" · ")}
            </div>
          )}

          <div className="panel">
            <h2>Cierres de caja {user.rol === "dueno" ? "de todas las sucursales" : "de la sucursal"} (últimos 30 días)</h2>
            {cierres.length === 0 ? (
              <p className="sub" style={{ margin: 0 }}>Aún no hay cierres de caja.</p>
            ) : (
              <div className="tabla-wrap">
                <table className="tabla tabla-compacta">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Cajero</th>
                      {user.rol === "dueno" && <th>Sucursal</th>}
                      <th className="num">Cobros</th>
                      <th className="num">Registrado</th>
                      <th className="num">Contado</th>
                      <th>Resultado</th>
                      <th>Observación</th>
                      <th>Revisión</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cierres.map((c) => (
                      <tr key={c.id}>
                        <td>{fechaCorta(c.fecha)}</td>
                        <td>{c.usuario}</td>
                        {user.rol === "dueno" && <td>{c.agencia}</td>}
                        <td className="num">{c.cobros}</td>
                        <td className="num">{soles(c.esperado)}</td>
                        <td className="num">{soles(c.contado)}</td>
                        <td>
                          <Diferencia esperado={c.esperado} contado={c.contado} />
                        </td>
                        <td>{c.observacion ?? "—"}</td>
                        <td>
                          {c.revisado_en ? (
                            <small>
                              {c.revisor} · {fechaLima(c.revisado_en)}
                            </small>
                          ) : puedeRevisar({ id: user.id, rol: user.rol, agenciaId: user.agenciaId }, c) ? (
                            <RevisarBtn cierreId={c.id} />
                          ) : (
                            <small>Pendiente{c.usuario_id === user.id ? " (la revisa el dueño)" : ""}</small>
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
      )}
    </>
  );
}
