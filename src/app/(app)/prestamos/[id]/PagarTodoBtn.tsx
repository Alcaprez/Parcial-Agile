"use client";

import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { cancelarPrestamo } from "@/app/actions/pagos";
import { parseMontoCentimos } from "@/lib/pagoValidacion";
import { IGV_ETIQUETA, igvDe } from "@/lib/igv";

const soles = (n: number) => new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(n);

type CuotaResumen = { numero: number; mora: number; saldo: number; deuda: number };

/**
 * "Pagar todo el préstamo": el cliente cancela en efectivo todas las cuotas pendientes de una vez,
 * con su mora y el interés de las cuotas que aún no vencen. Muestra el desglose antes de confirmar.
 */
export type PagarTodoDatos = { solicitudId: number; total: number; cuotas: CuotaResumen[] };

export default function PagarTodoBtn({
  solicitudId,
  total,
  cuotas,
}: {
  solicitudId: number;
  total: number;
  cuotas: CuotaResumen[];
}) {
  const [abierto, setAbierto] = useState(false);
  const [recibido, setRecibido] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errorRecibido, setErrorRecibido] = useState<string | null>(null);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [pending, start] = useTransition();

  // `total` es lo que se aplica a la deuda (se envía tal cual para detectar si cambió). Cada cuota lleva
  // además su IGV (18 %), calculado igual que en el servidor: el cliente paga total + IGV.
  const totalTexto = total.toFixed(2);
  const igvCuota = (c: CuotaResumen) => igvDe(Math.round(c.deuda * 100));
  const igvTotalC = cuotas.reduce((a, c) => a + igvCuota(c), 0);
  const totalC = Math.round(total * 100) + igvTotalC;
  const recibidoC = recibido.trim() ? parseMontoCentimos(recibido) : null;
  const vuelto = recibidoC !== null && recibidoC >= totalC ? (recibidoC - totalC) / 100 : null;
  const moraTotal = cuotas.reduce((a, c) => a + Math.round(c.mora * 100), 0) / 100;

  function confirmar() {
    setError(null);
    setErrorRecibido(null);
    if (recibidoC !== null && recibidoC < totalC) {
      setErrorRecibido("El efectivo recibido no puede ser menor al total a pagar (con IGV).");
      return;
    }
    start(async () => {
      const r = await cancelarPrestamo(solicitudId, totalTexto, recibido, clave);
      // Si vuelve, hubo error (si no, redirige al resumen). Nueva clave para el siguiente intento.
      if (r && !r.ok) {
        setError(r.mensaje);
        if (r.errores?.montoRecibido) setErrorRecibido(r.errores.montoRecibido);
        setClave(crypto.randomUUID());
      }
    });
  }

  return (
    <>
      <button className="btn sec" type="button" onClick={() => setAbierto(true)}>
        Pagar todo el préstamo ({soles(totalC / 100)} con IGV)
      </button>

      {/* El modal va en document.body: así, aunque el botón esté dentro del formulario de la cuota,
          un Enter en el campo de efectivo no envía ese otro formulario. */}
      {abierto &&
        createPortal(
          <div className="modal-fondo" role="dialog" aria-modal="true" aria-labelledby="pagar-todo">
            <div className="modal">
              <h2 id="pagar-todo">Pagar todo el préstamo</h2>
              <p>
                Se cancelan las {cuotas.length} cuotas pendientes en <strong>efectivo</strong>, con su mora y el interés
                de las cuotas que aún no vencen.
              </p>
              <div className="tabla-wrap" style={{ marginBottom: 12 }}>
                <table className="tabla tabla-compacta">
                  <thead>
                    <tr>
                      <th>Cuota</th>
                      <th className="num">Saldo</th>
                      <th className="num">Mora</th>
                      <th className="num">IGV</th>
                      <th className="num">A pagar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cuotas.map((c) => (
                      <tr key={c.numero}>
                        <td>{c.numero}</td>
                        <td className="num">{soles(c.saldo)}</td>
                        <td className="num">{c.mora > 0 ? soles(c.mora) : "—"}</td>
                        <td className="num">{soles(igvCuota(c) / 100)}</td>
                        <td className="num">{soles((Math.round(c.deuda * 100) + igvCuota(c)) / 100)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={4}>
                        <strong>
                          Total a pagar (incluye {soles(igvTotalC / 100)} de {IGV_ETIQUETA}
                          {moraTotal > 0 ? ` y ${soles(moraTotal)} de mora` : ""})
                        </strong>
                      </td>
                      <td className="num">
                        <strong>{soles(totalC / 100)}</strong>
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
                  {pending ? "Registrando…" : `Sí, cobrar ${soles(totalC / 100)}`}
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
