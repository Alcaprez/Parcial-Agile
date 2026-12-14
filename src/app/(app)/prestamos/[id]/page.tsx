import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import ReintentarBtn from "@/components/ReintentarBtn";
import { fechaLima, soles } from "@/lib/formato";
import { usuarioActual } from "@/lib/session";
import { obtenerPrestamo, puedeCobrar, type PrestamoDetalle } from "@/lib/prestamos";
import { ETIQUETA_COLOR, claseFila, fechaCorta } from "@/lib/etiquetasCobranza";
import { ETIQUETA_MEDIO } from "@/lib/pagoValidacion";
import { finDeMes, inicioMesSiguiente } from "@/lib/mora";
import PagoForm from "./PagoForm";
import JudicialBtn from "./JudicialBtn";
import PagarTodoBtn from "./PagarTodoBtn";

export const metadata = { title: "Préstamo — ALGARROBO" };

export default async function PrestamoDetalleHtml({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ pagar?: string; judicial?: string }>;
}) {
  const user = await usuarioActual();
  if (!user) redirect("/login");

  const { id: idParam } = await params;
  const sp = await searchParams;
  const id = Number(idParam);
  if (!Number.isInteger(id) || id <= 0) notFound();

  let p: PrestamoDetalle | null;
  try {
    p = await obtenerPrestamo(id);
  } catch (err) {
    console.error("detalle préstamo:", err);
    return (
      <div className="panel">
        <div className="aviso err" role="alert">
          No se pudo cargar el préstamo. Intente nuevamente.
        </div>
        <ReintentarBtn />
      </div>
    );
  }
  if (!p) notFound();

  // En vía judicial las cuotas no se muestran ni se cobran: solo se ven los datos y los pagos ya hechos.
  const esJudicial = p.judicialEn !== null;
  const cobra = !esJudicial && puedeCobrar(user, p.agenciaId);
  const siguienteCuota = p.cuotas.find((c) => !c.pagada);
  const aPagar =
    cobra && siguienteCuota && String(siguienteCuota.cuotaId) === sp.pagar ? siguienteCuota : undefined;
  const hayMora = p.cuotas.some((c) => !c.pagada && c.vencimiento < p.hoy);
  // Cancelar todo: hay al menos una cuota pendiente y no está abierto el cobro de una cuota.
  const pendientes = p.cuotas.filter((c) => !c.pagada);
  // Pagar varias cuotas (o todas): botón sobre el cronograma, visible también con el cobro de una cuota abierto.
  const puedePagarTodo = cobra && pendientes.length > 0 && p.totalDeuda > 0;
  const datosPagarTodo = {
    solicitudId: p.id,
    total: p.totalDeuda,
    cuotas: pendientes.map((c) => ({
      numero: c.numero,
      capital: c.capital,
      mora: c.deuda.mora,
      saldo: c.deuda.saldo,
      deuda: c.deuda.deuda,
    })),
  };
  const puedeJudicial = user.rol === "administrador" && user.agenciaId === p.agenciaId && hayMora && !p.judicialEn;

  return (
    <>
      <h1>
        Préstamo {p.codigo} <span className="badge">{p.estado}</span>
      </h1>
      <p className="sub">
        Sucursal {p.agencia} · hoy es {fechaCorta(p.hoy)}
        {!cobra && !esJudicial && " · solo lectura (no es de su sucursal o su rol no cobra)"}
      </p>

      {sp.judicial === "1" && (
        <div className="aviso ok" role="status">
          El préstamo pasó a vía judicial.
        </div>
      )}
      {esJudicial && p.judicialEn && (
        <div className="aviso warn" role="status">
          Préstamo en vía judicial desde el {fechaLima(p.judicialEn)}. Sus cuotas no se muestran ni se cobran
          desde el sistema.
        </div>
      )}

      <div className="panel">
        <h2 style={{ fontSize: 16, margin: "0 0 12px" }}>Datos del préstamo</h2>
        <dl className="detalle">
          <div>
            <dt>Cliente</dt>
            <dd>
              <Link href={`/clientes/${p.cliente.id}`}>{p.cliente.nombre}</Link> ({p.cliente.codigo})
            </dd>
          </div>
          <div>
            <dt>{p.cliente.tipoDoc}</dt>
            <dd>{p.cliente.documento}</dd>
          </div>
          <div>
            <dt>Monto aprobado</dt>
            <dd>{soles(p.monto)}</dd>
          </div>
          <div>
            <dt>Plazo</dt>
            <dd>{p.plazo} meses</dd>
          </div>
          {p.aprobadoEn && (
            <div>
              <dt>Aprobado</dt>
              <dd>{fechaLima(p.aprobadoEn)}</dd>
            </div>
          )}
          <div>
            <dt>Deuda total pendiente hoy (incluye mora)</dt>
            <dd>
              <strong>{soles(p.totalDeuda)}</strong>
            </dd>
          </div>
        </dl>
        {puedeJudicial && (
          <div className="acciones">
            <JudicialBtn solicitudId={p.id} codigo={p.codigo} />
          </div>
        )}
      </div>

      {aPagar && (
        <PagoForm
          key={aPagar.cuotaId}
          cuotaId={aPagar.cuotaId}
          numero={aPagar.numero}
          saldo={aPagar.deuda.saldo}
          mora={aPagar.deuda.mora}
          deuda={aPagar.deuda.deuda}
          moraDetenida={aPagar.deuda.moraDetenida}
          diasAtraso={aPagar.deuda.diasAtraso}
          hoy={p.hoy}
          apruebaTransferencia={user.rol === "administrador"}
          // El pago de varias cuotas ya está sobre el cronograma.
          pagarTodo={null}
        />
      )}

      {!esJudicial && (
        <>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              margin: "24px 0 8px",
            }}
          >
            <h2 style={{ fontSize: 18, margin: 0 }}>Cronograma y estado de cuotas</h2>
            {puedePagarTodo && (
              <PagarTodoBtn
                {...datosPagarTodo}
                etiqueta={pendientes.length > 1 ? "Pagar varias cuotas o todo el préstamo" : "Pagar el préstamo"}
              />
            )}
          </div>
          <div className="tabla-wrap">
            <table className="tabla">
              <thead>
                <tr>
                  <th>N.º</th>
                  <th>Vence</th>
                  <th className="num">Capital</th>
                  <th className="num">Interés</th>
                  <th className="num">Cuota</th>
                  <th className="num">Pagado</th>
                  <th className="num">Mora</th>
                  <th className="num">Total a pagar</th>
                  <th>Estado</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {p.cuotas.map((c) => (
                  <tr key={c.cuotaId} className={claseFila(c.color)} data-color={c.color}>
                    <td>{c.numero}</td>
                    <td>{fechaCorta(c.vencimiento)}</td>
                    <td className="num">{soles(c.capital)}</td>
                    <td className="num">{soles(c.interes)}</td>
                    <td className="num">
                      <strong>{soles(c.total)}</strong>
                    </td>
                    <td className="num">{c.deuda.pagado > 0 ? soles(c.deuda.pagado) : "—"}</td>
                    <td className="num">{c.pagada ? "—" : c.deuda.mora > 0 ? soles(c.deuda.mora) : "—"}</td>
                    <td className="num">{c.pagada ? "—" : soles(c.deuda.deuda)}</td>
                    <td>
                      <strong>{ETIQUETA_COLOR[c.color]}</strong>
                      {c.color === "rojo" && <small>{c.deuda.diasAtraso} días de atraso</small>}
                      {c.deuda.moraDetenida && !c.pagada && <small>Mora detenida hasta el {fechaCorta(finDeMes(p.hoy))}; se reanuda el {fechaCorta(inicioMesSiguiente(p.hoy))}</small>}
                      {c.pagada && c.pagadaEn && <small>el {fechaCorta(c.pagadaEn)}</small>}
                    </td>
                    <td>
                      {cobra && !c.pagada && (
                        c.cuotaId === siguienteCuota?.cuotaId ? (
                          <Link href={`/prestamos/${p.id}?pagar=${c.cuotaId}#pago`}>Pagar</Link>
                        ) : (
                          <small>Primero cuota {siguienteCuota?.numero}</small>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h2 style={{ fontSize: 18, margin: "24px 0 8px" }}>Pagos registrados</h2>
      {p.pagos.length === 0 ? (
        <div className="panel vacio">
          <p>Aún no se registraron pagos</p>
        </div>
      ) : (
        <div className="tabla-wrap">
          <table className="tabla">
            <thead>
              <tr>
                <th>Comprobante</th>
                <th>Fecha</th>
                <th>Cuota</th>
                <th>Medio</th>
                <th className="num">Mora</th>
                <th className="num">A cuota</th>
                <th className="num">IGV (18 %)</th>
                <th className="num">Total pagado</th>
                <th>Registró</th>
              </tr>
            </thead>
            <tbody>
              {p.pagos.map((g) => (
                <tr key={g.id}>
                  <td>
                    <Link href={`/prestamos/${p.id}/comprobante/${g.id}`}>{g.comprobante}</Link>
                  </td>
                  <td>{fechaLima(g.pagadoEn)}</td>
                  <td>{g.cuotaNumero}</td>
                  <td>
                    {ETIQUETA_MEDIO[g.medio] ?? g.medio}
                    {g.referencia && <small>op. {g.referencia}</small>}
                  </td>
                  <td className="num">{soles(g.moraAplicada)}</td>
                  <td className="num">{soles(g.cuotaAplicada)}</td>
                  <td className="num">{g.igv > 0 ? soles(g.igv) : "—"}</td>
                  <td className="num">{soles((Math.round(g.monto * 100) + Math.round(g.igv * 100)) / 100)}</td>
                  <td>{g.registradoPor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="acciones">
        <Link className="btn sec" href="/prestamos">
          Volver a préstamos
        </Link>
      </div>
    </>
  );
}