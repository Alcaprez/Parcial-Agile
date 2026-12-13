import Link from "next/link";
import { redirect } from "next/navigation";
import ReintentarBtn from "@/components/ReintentarBtn";
import { soles } from "@/lib/formato";
import { usuarioActual } from "@/lib/session";
import {
  FILTROS_ESTADO,
  listarPrestamos,
  parseConsulta,
  LIMITE_FILAS,
  type ResultadoLista,
} from "@/lib/prestamos";
import { ETIQUETA_COLOR, claseFila, fechaCorta } from "@/lib/etiquetasCobranza";

export const metadata = { title: "Préstamos — ALGARROBO" };

export default async function PrestamosPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[]; agencia?: string | string[]; estado?: string | string[] }>;
}) {
  const user = await usuarioActual();
  if (!user) redirect("/login");

  const sp = await searchParams;
  const consulta = parseConsulta(
    {
      q: Array.isArray(sp.q) ? sp.q[0] : sp.q,
      agencia: Array.isArray(sp.agencia) ? sp.agencia[0] : sp.agencia,
      estado: Array.isArray(sp.estado) ? sp.estado[0] : sp.estado,
    },
    user,
  );

  let res: ResultadoLista | null;
  try {
    res = await listarPrestamos(consulta, user);
  } catch (err) {
    console.error("listar préstamos:", err);
    res = null;
  }

  const tieneAgencia = user.agenciaId !== null;

  return (
    <>
      <h1>Préstamos</h1>
      <p className="sub">
        {consulta.inicial
          ? `${tieneAgencia ? `Sucursal ${user.agencia}` : "Todas las sucursales"} · préstamos con cuota del mes actual y morosos`
          : "Resultado de la búsqueda"}
        {res ? ` · hoy es ${fechaCorta(res.hoy)}` : ""}
      </p>

      <form action="/prestamos" method="get" role="search" className="panel">
        <div className="filtros">
          <div className="campo">
            <label htmlFor="q">Buscar</label>
            <input
              id="q"
              type="search"
              name="q"
              defaultValue={consulta.q}
              maxLength={100}
              placeholder="DNI/RUC, nombre, razón social o código (SOL-0001)"
            />
          </div>
          {tieneAgencia && (
            <div className="campo">
              <label htmlFor="agencia">Sucursal</label>
              <select id="agencia" name="agencia" defaultValue={consulta.agencia}>
                <option value="mia">Mi sucursal ({user.agencia})</option>
                <option value="todas">Todas las sucursales</option>
              </select>
            </div>
          )}
          <div className="campo">
            <label htmlFor="estado">Estado</label>
            <select id="estado" name="estado" defaultValue={consulta.estado}>
              {FILTROS_ESTADO.map((e) => (
                <option key={e.valor} value={e.valor}>
                  {e.etiqueta}
                </option>
              ))}
            </select>
          </div>
          <div className="acciones">
            <button type="submit" className="btn">
              Buscar
            </button>
            {!consulta.inicial && (
              <Link href="/prestamos" className="btn sec">
                Limpiar
              </Link>
            )}
          </div>
        </div>
        <p className="ayuda" style={{ margin: "8px 0 0", color: "var(--muted)" }}>
          Al buscar por DNI/RUC, nombre o código se busca en todas las sucursales e incluye los pagados y
          los judiciales. Use los filtros para acotar el resultado.
        </p>
      </form>

      <div className="leyenda" aria-label="Leyenda de colores">
        <span className="chip rojo">
          <i /> Moroso{res ? ` (${res.conteo.rojo})` : ""}
        </span>
        <span className="chip amarillo">
          <i /> Vence hoy{res ? ` (${res.conteo.amarillo})` : ""}
        </span>
        <span className="chip verde">
          <i /> Vence esta semana{res ? ` (${res.conteo.verde})` : ""}
        </span>
        <span className="chip negro">
          <i /> Pagada{res ? ` (${res.conteo.negro})` : ""}
        </span>
      </div>

      {res === null ? (
        <div className="panel">
          <div className="aviso err" role="alert">
            No se pudo cargar la lista de préstamos. Verifique su conexión e intente nuevamente.
          </div>
          <ReintentarBtn />
        </div>
      ) : res.filas.length === 0 ? (
        <div className="panel vacio">
          <p>
            {consulta.inicial
              ? "No hay préstamos con cuota del mes actual ni morosos en su sucursal"
              : "No se encontraron préstamos con esos criterios"}
          </p>
        </div>
      ) : (
        <>
          {consulta.inicial && (
            <p className="ayuda" style={{ margin: "0 0 10px", color: "var(--muted)" }}>
              Cada fila es un préstamo y muestra su cuota corriente, que es la que toca cobrar. Los préstamos pagados en días anteriores, los judiciales y los de otras sucursales no se muestran aquí: búsquelos por DNI/RUC, nombre o código, o use los filtros.
            </p>
          )}
          {res.truncado && (
            <div className="aviso warn" role="status">
              Se muestran los primeros {LIMITE_FILAS} préstamos. Afine la búsqueda para ver el resto.
            </div>
          )}
          <div className="tabla-wrap">
            <table className="tabla tabla-compacta">
              <thead>
                <tr>
                  <th>Préstamo</th>
                  <th>Cliente</th>
                  <th>Cuota a cobrar</th>
                  <th>Vence</th>
                  <th className="num">Cuota S/</th>
                  <th className="num">Mora</th>
                  <th className="num">Total a pagar</th>
                  <th>Estado</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {res.filas.map((f) => (
                  <tr key={f.solicitudId} className={claseFila(f.color)} data-color={f.color}>
                    <td>
                      {f.codigo}
                      <small>
                        {f.estadoPrestamo} · {f.agencia}
                      </small>
                    </td>
                    <td style={{ minWidth: 190 }}>
                      {f.cliente}
                      <small>{f.documento}</small>
                    </td>
                    <td>
                      {f.numero}/{f.plazo}
                      <small>{f.cuotasPagadas} pagadas</small>
                    </td>
                    <td>{fechaCorta(f.vencimiento)}</td>
                    <td className="num">{soles(f.total)}</td>
                    <td className="num">{f.deuda.mora > 0 ? soles(f.deuda.mora) : "—"}</td>
                    <td className="num">
                      {f.pagada ? "—" : soles(f.deuda.deuda)}
                      {f.saldoPrestamo > 0 && <small>saldo {soles(f.saldoPrestamo)}</small>}
                    </td>
                    <td>
                      <strong>{ETIQUETA_COLOR[f.color]}</strong>
                      {f.deuda.moraDetenida && !f.pagada && <small>Mora detenida este mes</small>}
                      {f.color === "rojo" && (
                        <small>
                          {f.deuda.diasAtraso} días de atraso
                          {f.cuotasVencidas > 1 && ` · ${f.cuotasVencidas} cuotas vencidas`}
                        </small>
                      )}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {f.puedePagar && (
                        <Link href={`/prestamos/${f.solicitudId}?pagar=${f.cuotaId}#pago`}>Pagar</Link>
                      )}
                      {f.puedePagar && " · "}
                      <Link href={`/prestamos/${f.solicitudId}`}>Ver</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}