"use client";

import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { cancelarPrestamo } from "@/app/actions/pagos";
import { parseMontoCentimos } from "@/lib/pagoValidacion";
import { IGV_ETIQUETA, igvDe } from "@/lib/igv";
import { desgloseSaldo } from "@/lib/cancelacion";

const soles = (n: number) => new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(n);
const s = (c: number) => soles(c / 100);
const nCuotas = (k: number) => (k === 1 ? "1 cuota" : `${k} cuotas`);

type CuotaResumen = { numero: number; capital: number; mora: number; saldo: number; deuda: number };

/**
 * "Pagar todo el préstamo": el cliente paga en efectivo varias cuotas pendientes de una vez, o todas,
 * con su mora y el interés de las cuotas que aún no vencen. Elige cuántas con − / +: siempre las más
 * antiguas primero (no se puede saltar una cuota). Muestra el desglose antes de confirmar.
 */
export type PagarTodoDatos = { solicitudId: number; total: number; cuotas: CuotaResumen[] };

export default function PagarTodoBtn({
  solicitudId,
  total,
  cuotas,
  etiqueta = "Pagar todo el préstamo",
}: {
  solicitudId: number;
  total: number;
  cuotas: CuotaResumen[];
  /** Texto del botón; al lado va la deuda total (sin IGV). */
  etiqueta?: string;
}) {
  // Igual que el servidor (planCancelacion): en orden de cuota y solo las que aún deben algo.
  const pendientes = [...cuotas]
    .sort((a, b) => a.numero - b.numero)
    .filter((c) => Math.round(c.deuda * 100) > 0);
  const maximo = pendientes.length;

  const [abierto, setAbierto] = useState(false);
  const [cantidad, setCantidad] = useState(maximo);
  const [recibido, setRecibido] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errorRecibido, setErrorRecibido] = useState<string | null>(null);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [pending, start] = useTransition();

  // Siempre entre 1 y las cuotas pendientes, aunque la lista cambie al recargar.
  const n = Math.min(Math.max(1, cantidad), Math.max(1, maximo));
  const todas = n === maximo;

  // Cada cuota con su saldo separado en capital e interés, su mora y su IGV (todo en céntimos).
  const filas = pendientes.map((c, i) => {
    const { capitalC, interesC } = desgloseSaldo(Math.round(c.saldo * 100), Math.round(c.capital * 100));
    const deudaC = Math.round(c.deuda * 100);
    const igvC = igvDe(deudaC);
    return {
      numero: c.numero,
      elegida: i < n,
      capitalC,
      interesC,
      moraC: Math.round(c.mora * 100),
      deudaC,
      igvC,
      totalC: deudaC + igvC,
    };
  });
  const elegidas = filas.filter((f) => f.elegida);
  const suma = (k: "capitalC" | "interesC" | "moraC" | "deudaC" | "igvC" | "totalC") =>
    elegidas.reduce((a, f) => a + f[k], 0);

  // Lo que se aplica a la deuda (se envía para que el servidor detecte si cambió) y lo que paga el cliente.
  const deudaC = suma("deudaC");
  const igvTotalC = suma("igvC");
  const totalC = deudaC + igvTotalC;
  const recibidoC = recibido.trim() ? parseMontoCentimos(recibido) : null;
  const vuelto = recibidoC !== null && recibidoC >= totalC ? (recibidoC - totalC) / 100 : null;
  const quedan = maximo - n;
  const primera = elegidas[0]?.numero;
  const ultima = elegidas[elegidas.length - 1]?.numero;
  const queSePaga = todas
    ? `Se cancelan las ${nCuotas(maximo)} pendientes`
    : n === 1
      ? `Se paga la cuota ${primera}`
      : `Se pagan las cuotas ${primera} a ${ultima}`;

  function cambiarCantidad(nueva: number) {
    setCantidad(Math.min(Math.max(1, nueva), maximo));
    setError(null);
    setErrorRecibido(null);
  }

  function abrir() {
    setCantidad(maximo);
    setRecibido("");
    setError(null);
    setErrorRecibido(null);
    setAbierto(true);
  }

  function confirmar() {
    setError(null);
    setErrorRecibido(null);
    if (maximo === 0) {
      setError("Este préstamo ya no tiene cuotas pendientes. Recargue la página.");
      return;
    }
    if (recibido.trim() && recibidoC === null) {
      setErrorRecibido("Ingrese un monto recibido válido.");
      return;
    }
    if (recibidoC !== null && recibidoC < totalC) {
      setErrorRecibido("El efectivo recibido no puede ser menor al total a pagar (con IGV).");
      return;
    }
    start(async () => {
      const r = await cancelarPrestamo(solicitudId, (deudaC / 100).toFixed(2), recibido, clave, n);
      // Si vuelve, hubo error (si no, redirige al resumen). Nueva clave para el siguiente intento.
      if (r && !r.ok) {
        setError(r.mensaje);
        if (r.errores?.montoRecibido) setErrorRecibido(r.errores.montoRecibido);
        setClave(crypto.randomUUID());
      }
    });
  }

  if (maximo === 0) return null;

  return (
    <>
      <button className="btn sec" type="button" onClick={abrir}>
        {etiqueta} ({soles(total)})
      </button>

      {/* El modal va en document.body: así, aunque el botón esté dentro del formulario de la cuota,
          un Enter en el campo de efectivo no envía ese otro formulario. */}
      {abierto &&
        createPortal(
          <div className="modal-fondo" role="dialog" aria-modal="true" aria-labelledby="pagar-todo">
            <div className="modal" style={{ maxWidth: 640 }}>
              <h2 id="pagar-todo">{todas ? "Pagar todo el préstamo" : `Pagar ${nCuotas(n)}`}</h2>

              <div className="campo" style={{ marginBottom: 10 }}>
                <label id="cantidad-lbl">Cuotas a pagar</label>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn sec"
                    onClick={() => cambiarCantidad(n - 1)}
                    disabled={pending || n <= 1}
                    aria-label="Pagar una cuota menos"
                    style={{ minWidth: 44 }}
                  >
                    −
                  </button>
                  <output
                    aria-labelledby="cantidad-lbl"
                    aria-live="polite"
                    style={{ minWidth: 70, textAlign: "center", fontSize: 18 }}
                  >
                    <strong>{n}</strong> de {maximo}
                  </output>
                  <button
                    type="button"
                    className="btn sec"
                    onClick={() => cambiarCantidad(n + 1)}
                    disabled={pending || n >= maximo}
                    aria-label="Pagar una cuota más"
                    style={{ minWidth: 44 }}
                  >
                    +
                  </button>
                  {!todas && (
                    <button
                      type="button"
                      className="btn sec"
                      onClick={() => cambiarCantidad(maximo)}
                      disabled={pending}
                    >
                      Todas
                    </button>
                  )}
                </div>
                <span className="ayuda">
                  Se pagan siempre las cuotas más antiguas primero: no se puede saltar una cuota.
                </span>
              </div>

              <p>
                {queSePaga} en <strong>efectivo</strong>, con su mora y el interés de las cuotas que aún no vencen. La deuda es de{" "}
                <strong>{s(deudaC)}</strong>; al cobrar se suma el {IGV_ETIQUETA} de cada cuota ({s(igvTotalC)}).
                {quedan > 0 && ` Quedarán ${nCuotas(quedan)} pendientes.`}
              </p>

              <div className="tabla-wrap" style={{ marginBottom: 12 }}>
                <table className="tabla tabla-compacta">
                  <thead>
                    <tr>
                      <th>Cuota</th>
                      <th className="num">Capital</th>
                      <th className="num">Interés</th>
                      <th className="num">Mora</th>
                      <th className="num">{IGV_ETIQUETA}</th>
                      <th className="num">A pagar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filas.map((f) => (
                      <tr
                        key={f.numero}
                        style={f.elegida ? undefined : { opacity: 0.4 }}
                        title={f.elegida ? undefined : "No se paga ahora"}
                      >
                        <td>
                          {f.numero}
                          {!f.elegida && <span className="sr-only"> (no se paga ahora)</span>}
                        </td>
                        <td className="num">{s(f.capitalC)}</td>
                        <td className="num">{f.interesC > 0 ? s(f.interesC) : "—"}</td>
                        <td className="num">{f.moraC > 0 ? s(f.moraC) : "—"}</td>
                        <td className="num">{s(f.igvC)}</td>
                        <td className="num">{s(f.totalC)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>
                        <strong>Total ({nCuotas(n)})</strong>
                      </td>
                      <td className="num">{s(suma("capitalC"))}</td>
                      <td className="num">{s(suma("interesC"))}</td>
                      <td className="num">{suma("moraC") > 0 ? s(suma("moraC")) : "—"}</td>
                      <td className="num">{s(igvTotalC)}</td>
                      <td className="num">
                        <strong>{s(totalC)}</strong>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="campo">
                <label htmlFor="recibido-todo">Efectivo recibido en ventanilla (S/)</label>
                <input
                  id="recibido-todo"
                  inputMode="decimal"
                  placeholder={`Ej. ${Math.ceil(totalC / 100)}.00 (opcional)`}
                  value={recibido}
                  onChange={(e) => {
                    setRecibido(e.target.value);
                    setErrorRecibido(null);
                    setError(null);
                  }}
                  className={errorRecibido ? "invalido" : ""}
                  aria-invalid={Boolean(errorRecibido)}
                  autoComplete="off"
                />
                {errorRecibido ? (
                  <span className="error">{errorRecibido}</span>
                ) : vuelto !== null ? (
                  <span className="ayuda">Vuelto: {soles(vuelto)}</span>
                ) : null}
              </div>
              {error && !errorRecibido && (
                <div className="aviso err" role="alert">
                  {error}
                </div>
              )}

              <div className="acciones">
                <button className="btn" type="button" onClick={confirmar} disabled={pending}>
                  {pending ? "Registrando…" : `Sí, cobrar ${s(totalC)}`}
                </button>
                <button className="btn sec" type="button" onClick={() => setAbierto(false)} disabled={pending}>
                  Cancelar
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
