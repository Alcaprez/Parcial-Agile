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
import { claseFila, etiquetaEstado, fechaCorta } from "@/lib/etiquetasCobranza";
import { finDeMes } from "@/lib/mora";

export const metadata = { title: "Préstamos — ALGARROBO" };

export default async function PrestamosPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string | string[];
    qprev?: string | string[];
    agencia?: string | string[];
    estado?: string | string[];
    color?: string | string[];
  }>;
}) {
  const user = await usuarioActual();
  if (!user) redirect("/login");

  const sp = await searchParams;
  const uno = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const consulta = parseConsulta(
    {
      q: uno(sp.q),
      qprev: uno(sp.qprev),
      agencia: uno(sp.agencia),
      estado: uno(sp.estado),
      color: uno(sp.color),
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

  // Enlace de un contador de la leyenda: mismos filtros + ese color (pulsarlo de nuevo lo quita).
  const hrefColor = (color: "rojo" | "amarillo" | "verde" | "negro") => {
    const u = new URLSearchParams();
    if (consulta.q) {
      u.set("q", consulta.q);
      u.set("qprev", consulta.q); // mismo texto: los filtros mandan
    }
    u.set("agencia", consulta.agencia);
    u.set("estado", consulta.estado);
    if (consulta.color !== color) u.set("color", color);
    return `/prestamos?${u.toString()}`;
  };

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
        {/* Texto de la búsqueda anterior: si cambia, es una búsqueda nueva y se busca en todo. */}
        <input type="hidden" name="qprev" value={consulta.q} />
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
      </form>

      <div className="leyenda" aria-label="Leyenda de colores">
        <Link href={hrefColor("rojo")} className={`chip rojo${consulta.color === "rojo" ? " activo" : ""}`}>
          <i /> Moroso{res ? ` (${res.conteo.rojo})` : ""}
        </Link>
        <Link href={hrefColor("amarillo")} className={`chip amarillo${consulta.color === "amarillo" ? " activo" : ""}`}>
          <i /> Vence hoy{res ? ` (${res.conteo.amarillo})` : ""}
        </Link>
        <Link href={hrefColor("verde")} className={`chip verde${consulta.color === "verde" ? " activo" : ""}`}>
          <i /> Vence esta semana, hasta el domingo{res ? ` (${res.conteo.verde})` : ""}
        </Link>
        {/* En "Vigentes y morosos" no hay cuotas pagadas: no se muestra ese contador. */}
        {consulta.estado !== "inicial" && (
          <Link href={hrefColor("negro")} className={`chip negro${consulta.color === "negro" ? " activo" : ""}`}>
            <i /> Pagada{res ? ` (${res.conteo.negro})` : ""}
          </Link>
        )}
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
              ? "No hay préstamos vigentes en el mes actual ni morosos en su sucursal"
              : "No se encontraron préstamos con esos criterios"}
          </p>
        </div>
      ) : (
        <>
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
                    {f.judicial ? (
                      // Vía judicial: sus cuotas no se muestran ni se cobran desde aquí.
                      <td colSpan={5}>
                        <small style={{ marginTop: 0 }}>En vía judicial: las cuotas no se muestran ni se cobran.</small>
                      </td>
                    ) : (
                      <>
                        <td>
                          {f.numero}/{f.plazo}
                          <small>{f.cuotasPagadas} pagadas</small>
                        </td>
                        <td>{fechaCorta(f.vencimiento)}</td>
                        <td className="num">{soles(f.total)}</td>
                        <td className="num">{f.deuda.mora > 0 ? soles(f.deuda.mora) : "—"}</td>
                        <td className="num">{f.pagada ? "—" : soles(f.deuda.deuda)}</td>
                      </>
                    )}
                    <td>
                      <strong>{f.judicial ? "Judicial" : etiquetaEstado(f.color, f.estadoPrestamo)}</strong>
                      {!f.judicial && (
                        <>
                          {f.pagada && f.pagadaEn && <small>Cuota {f.numero} pagada el {fechaCorta(f.pagadaEn)}</small>}
                          {f.proxNumero !== null && (
                            <small>
                              Próxima: cuota {f.proxNumero}, vence {fechaCorta(f.proxVence ?? "")}
                            </small>
                          )}
                          {f.deuda.moraDetenida && !f.pagada && (
                            <small>Mora detenida hasta el {fechaCorta(finDeMes(res.hoy))}</small>
                          )}
                          {f.color === "rojo" && (
                            <small>
                              {f.deuda.diasAtraso} días de atraso
                              {f.cuotasVencidas > 1 && ` · ${f.cuotasVencidas} cuotas vencidas`}
                            </small>
                          )}
                        </>
                      )}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {f.puedePagar && (
                        <Link href={`/prestamos/${f.solicitudId}?pagar=${f.proxCuotaId ?? f.cuotaId}#pago`}>Pagar</Link>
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