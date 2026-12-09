"use client";

import { useRef, useState, useTransition } from "react";
import { registrarPago } from "@/app/actions/pagos";
import {
  MEDIOS_PAGO,
  ETIQUETA_MEDIO,
  parseMontoCentimos,
  validarPago,
  type ErroresPago,
} from "@/lib/pagoValidacion";

const soles = (n: number) =>
  new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(n);

export default function PagoForm({
  cuotaId,
  numero,
  saldo,
  mora,
  deuda,
  moraDetenida,
}: {
  cuotaId: number;
  numero: number;
  saldo: number;
  mora: number;
  deuda: number;
  moraDetenida: boolean;
}) {
  const [monto, setMonto] = useState(deuda.toFixed(2));
  const [medio, setMedio] = useState("efectivo");
  const [referencia, setReferencia] = useState("");
  const [errores, setErrores] = useState<ErroresPago>({});
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [pending, start] = useTransition();
  // Una clave por formulario abierto: si se envía dos veces, el servidor no cobra dos veces.
  const clave = useRef<string>(crypto.randomUUID());

  const deudaC = Math.round(deuda * 100);
  const montoC = parseMontoCentimos(monto);
  const queda = montoC !== null && montoC <= deudaC ? (deudaC - montoC) / 100 : null;
  const aMora = montoC !== null ? Math.min(montoC, Math.round(mora * 100)) / 100 : 0;

  function alEnviar(e: React.FormEvent) {
    e.preventDefault();
    setMensaje(null);
    const errs = validarPago({ monto, medio, referencia }, deudaC);
    setErrores(errs);
    if (Object.keys(errs).length === 0) setConfirmando(true);
  }

  function confirmar() {
    start(async () => {
      const r = await registrarPago(cuotaId, { monto, medio, referencia }, clave.current);
      // Si salió bien, la acción redirige al comprobante.
      if (r && !r.ok) {
        setConfirmando(false);
        setMensaje(r.mensaje);
        if (r.errores) setErrores(r.errores);
      }
    });
  }

  return (
    <form onSubmit={alEnviar} noValidate id="pago">
      <div className="panel">
        <h2 style={{ fontSize: 16, margin: "0 0 12px" }}>Registrar pago — cuota {numero}</h2>

        <dl className="detalle" style={{ marginBottom: 16 }}>
          <div>
            <dt>Saldo de la cuota</dt>
            <dd>{soles(saldo)}</dd>
          </div>
          <div>
            <dt>Mora acumulada (1 % diario)</dt>
            <dd>{soles(mora)}</dd>
          </div>
          <div>
            <dt>Total para cancelar hoy</dt>
            <dd>
              <strong>{soles(deuda)}</strong>
            </dd>
          </div>
        </dl>
        {moraDetenida && (
          <div className="aviso warn" role="status">
            Ya hubo una amortización este mes: la mora está detenida hasta fin de mes y se reanuda el día 1 del mes siguiente sobre el saldo.
          </div>
        )}
        {mensaje && (
          <div className="aviso err" role="alert">
            {mensaje}
          </div>
        )}

        <div className="grid">
          <div className="campo">
            <label htmlFor="monto">Monto a pagar (S/) *</label>
            <input
              id="monto"
              inputMode="decimal"
              value={monto}
              onChange={(e) => {
                setMonto(e.target.value);
                setErrores((p) => ({ ...p, monto: undefined }));
              }}
              className={errores.monto ? "invalido" : ""}
              aria-invalid={Boolean(errores.monto)}
              autoComplete="off"
            />
            {errores.monto ? (
              <span className="error">{errores.monto}</span>
            ) : (
              <span className="ayuda">
                Puede pagar todo o una parte. Todo pago se aplica primero a la mora y luego a la cuota.
              </span>
            )}
          </div>

          <div className="campo">
            <label id="medio-lbl">Medio de pago *</label>
            <div className="medios" role="radiogroup" aria-labelledby="medio-lbl">
              {MEDIOS_PAGO.map((m) => (
                <label key={m.valor}>
                  <input
                    type="radio"
                    name="medio"
                    value={m.valor}
                    checked={medio === m.valor}
                    onChange={() => {
                      setMedio(m.valor);
                      setErrores((p) => ({ ...p, medio: undefined, referencia: undefined }));
                    }}
                  />
                  {m.etiqueta}
                </label>
              ))}
            </div>
            {errores.medio && <span className="error">{errores.medio}</span>}
          </div>

          {medio !== "efectivo" && (
            <div className="campo">
              <label htmlFor="referencia">N.º de operación *</label>
              <input
                id="referencia"
                value={referencia}
                maxLength={30}
                onChange={(e) => {
                  setReferencia(e.target.value);
                  setErrores((p) => ({ ...p, referencia: undefined }));
                }}
                className={errores.referencia ? "invalido" : ""}
                aria-invalid={Boolean(errores.referencia)}
                autoComplete="off"
              />
              {errores.referencia ? (
                <span className="error">{errores.referencia}</span>
              ) : (
                <span className="ayuda">
                  {medio === "yape" ? "Número de operación que muestra la constancia de Yape." : "Número de operación de la transferencia."}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="acciones">
          <button className="btn" type="submit" disabled={pending}>
            Registrar pago
          </button>
          <button
            className="btn sec"
            type="button"
            onClick={() => {
              setMonto(deuda.toFixed(2));
              setErrores((p) => ({ ...p, monto: undefined }));
            }}
          >
            Pagar todo ({soles(deuda)})
          </button>
        </div>
      </div>

      {confirmando && (
        <div className="modal-fondo" role="dialog" aria-modal="true" aria-labelledby="conf-pago">
          <div className="modal">
            <h2 id="conf-pago">Confirmar pago</h2>
            <p>
              Cuota {numero}: <strong>{soles((montoC ?? 0) / 100)}</strong> por {ETIQUETA_MEDIO[medio]}
              {medio !== "efectivo" ? ` (op. ${referencia.trim().toUpperCase()})` : ""}.
            </p>
            <p className="sub" style={{ marginBottom: 0 }}>
              {aMora > 0 ? `${soles(aMora)} se aplican a la mora. ` : ""}
              {queda !== null && queda > 0 ? `Quedará pendiente ${soles(queda)} de esta cuota.` : "La cuota quedará cancelada."}
            </p>
            <div className="acciones">
              <button className="btn" type="button" onClick={confirmar} disabled={pending}>
                {pending ? "Registrando…" : "Sí, registrar"}
              </button>
              <button className="btn sec" type="button" onClick={() => setConfirmando(false)} disabled={pending}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}