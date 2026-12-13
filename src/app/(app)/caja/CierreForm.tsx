"use client";

import { useState, useTransition } from "react";
import { cerrarCaja } from "@/app/actions/caja";
import { evaluarCierre, etiquetaDiferencia, parseContadoCentimos } from "@/lib/caja";
import { soles } from "@/lib/formato";

export default function CierreForm({ esperado }: { esperado: number }) {
  const [contado, setContado] = useState("");
  const [observacion, setObservacion] = useState("");
  const [errores, setErrores] = useState<{ contado?: string; observacion?: string }>({});
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [pending, start] = useTransition();

  const esperadoC = Math.round(esperado * 100);
  const contadoC = contado.trim() ? parseContadoCentimos(contado) : null;
  const diferencia = contadoC === null ? null : (contadoC - esperadoC) / 100;
  const etiqueta = diferencia === null ? null : etiquetaDiferencia(diferencia);

  function alEnviar(e: React.FormEvent) {
    e.preventDefault();
    setMensaje(null);
    const ev = evaluarCierre(esperadoC, contado, observacion);
    if (!ev.ok) {
      setErrores(ev.errores);
      return;
    }
    setErrores({});
    setConfirmando(true);
  }

  function confirmar() {
    start(async () => {
      const r = await cerrarCaja(contado, observacion);
      if (r && !r.ok) {
        setConfirmando(false);
        setMensaje(r.mensaje);
        if (r.errores) setErrores(r.errores);
      }
    });
  }

  return (
    <form onSubmit={alEnviar} noValidate>
      {mensaje && (
        <div className="aviso err" role="alert">
          {mensaje}
        </div>
      )}
      <div className="grid">
        <div className="campo">
          <label htmlFor="contado">Efectivo contado de los cobros (S/) *</label>
          <input
            id="contado"
            inputMode="decimal"
            value={contado}
            onChange={(e) => {
              setContado(e.target.value);
              setErrores((p) => ({ ...p, contado: undefined }));
            }}
            className={errores.contado ? "invalido" : ""}
            aria-invalid={Boolean(errores.contado)}
            placeholder="Sin contar el fondo de sencillo"
            autoComplete="off"
          />
          {errores.contado ? (
            <span className="error">{errores.contado}</span>
          ) : diferencia !== null ? (
            <span className="ayuda">
              {etiqueta === "Cuadra" ? (
                <strong>Cuadra con lo registrado.</strong>
              ) : (
                <>
                  <strong>
                    {etiqueta}: {soles(Math.abs(diferencia))}
                  </strong>{" "}
                  frente a lo registrado ({soles(esperado)}).
                </>
              )}
            </span>
          ) : (
            <span className="ayuda">Cuente solo el dinero de los cobros; el fondo de sencillo no entra.</span>
          )}
        </div>
        <div className="campo">
          <label htmlFor="observacion">
            Observación{diferencia !== null && diferencia !== 0 ? " *" : " (opcional)"}
          </label>
          <input
            id="observacion"
            value={observacion}
            maxLength={500}
            onChange={(e) => {
              setObservacion(e.target.value);
              setErrores((p) => ({ ...p, observacion: undefined }));
            }}
            className={errores.observacion ? "invalido" : ""}
            aria-invalid={Boolean(errores.observacion)}
            placeholder="Obligatoria si hay faltante o sobrante"
            autoComplete="off"
          />
          {errores.observacion && <span className="error">{errores.observacion}</span>}
        </div>
      </div>
      <div className="acciones">
        <button className="btn" type="submit" disabled={pending}>
          Cerrar caja del día
        </button>
      </div>

      {confirmando && (
        <div className="modal-fondo" role="dialog" aria-modal="true" aria-labelledby="conf-caja">
          <div className="modal">
            <h2 id="conf-caja">Cerrar caja del día</h2>
            <p>
              Registrado: <strong>{soles(esperado)}</strong> · Contado:{" "}
              <strong>{soles((contadoC ?? 0) / 100)}</strong> ·{" "}
              <strong>
                {etiqueta}
                {diferencia ? ` ${soles(Math.abs(diferencia))}` : ""}
              </strong>
            </p>
            <p className="sub" style={{ marginBottom: 0 }}>
              Después de cerrar ya no podrá registrar más cobros en efectivo hoy. El cierre lo revisará el
              administrador de la sucursal (o el dueño, si usted es el administrador).
            </p>
            <div className="acciones">
              <button className="btn" type="button" onClick={confirmar} disabled={pending}>
                {pending ? "Cerrando…" : "Sí, cerrar caja"}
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
