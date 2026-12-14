"use client";

import { useMemo, useState, useTransition } from "react";
import { crearSolicitud } from "@/app/actions/crearSolicitud";
import { generarCronograma } from "@/lib/cronograma";
import {
  PLAZO_MAXIMO,
  PLAZO_MINIMO,
  TASA_MENSUAL,
  acotarPlazo,
  montoMinimoParaPlazo,
  parseFechaRegistro,
  parseMonto,
  parsePlazo,
  solicitudVacia,
  validarSolicitud,
  type SolicitudInput,
} from "@/lib/reglas";
import { soles } from "@/lib/formato";
import TablaCronograma from "@/components/TablaCronograma";
import type { Errores } from "@/lib/validators";

export default function SolicitudForm({
  clienteId,
  disponible,
  hoy,
}: {
  clienteId: number;
  disponible: number;
  /** Hoy en Lima (YYYY-MM-DD): valor inicial de la fecha de registro. */
  hoy: string;
}) {
  const [v, setV] = useState<SolicitudInput>({ ...solicitudVacia, fechaRegistro: hoy });
  const [errores, setErrores] = useState<Errores>({});
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const monto = parseMonto(v.monto);
  const plazo = parsePlazo(v.plazo);
  // Simula solo con datos válidos: monto dentro del disponible y plazo de 1 a 50 con S/ 1 de capital por mes.
  const fechaRegistro = parseFechaRegistro(v.fechaRegistro);
  const simulable =
    monto !== null &&
    monto <= disponible &&
    plazo !== null &&
    monto >= montoMinimoParaPlazo(plazo) &&
    fechaRegistro !== null;

  // El cronograma parte de la fecha de registro (libre: puede ser de hace años).
  const cronograma = useMemo(
    () => (simulable ? generarCronograma(monto, plazo, TASA_MENSUAL, fechaRegistro) : null),
    [simulable, monto, plazo, fechaRegistro],
  );

  function cambiar(name: keyof SolicitudInput, valor: string) {
    const limpio =
      name === "monto" ? valor.replace(/[^\d.,]/g, "") : name === "plazo" ? valor.replace(/\D/g, "").slice(0, 2) : valor;
    setV((p) => ({ ...p, [name]: limpio }));
    if (errores[name]) setErrores((p) => ({ ...p, [name]: "" }));
    setMensaje(null);
  }

  /** Botones − / +: suman o restan un mes sin salir de 1 a 50. */
  function pasoPlazo(delta: number) {
    const actual = parsePlazo(v.plazo);
    cambiar("plazo", String(actual === null ? (delta > 0 ? PLAZO_MINIMO : PLAZO_MAXIMO) : acotarPlazo(actual + delta)));
  }

  function alEnviar(e: React.FormEvent) {
    e.preventDefault();
    setMensaje(null);
    const errs = validarSolicitud(v, disponible);
    setErrores(errs);
    if (Object.keys(errs).length > 0) return;

    start(async () => {
      const r = await crearSolicitud(clienteId, v);
      // Si hubo éxito, la acción redirige al detalle del cliente.
      if (r && !r.ok) {
        if (r.errores) setErrores(r.errores);
        if (r.mensaje) setMensaje(r.mensaje);
      }
    });
  }

  const totalPagar = cronograma?.reduce((a, c) => a + c.total, 0) ?? 0;

  return (
    <form onSubmit={alEnviar} noValidate>
      {mensaje && (
        <div className="aviso err" role="alert">
          {mensaje}
        </div>
      )}

      <div className="panel">
        <div className="grid">
          <div className="campo">
            <label htmlFor="monto">Monto solicitado (S/) *</label>
            <input
              id="monto"
              inputMode="decimal"
              maxLength={8}
              value={v.monto}
              onChange={(e) => cambiar("monto", e.target.value)}
              className={errores.monto ? "invalido" : ""}
              aria-invalid={Boolean(errores.monto)}
              autoComplete="off"
            />
            {errores.monto ? (
              <span className="error">{errores.monto}</span>
            ) : (
              <span className="ayuda">Mayor a S/ 0 y hasta el límite disponible</span>
            )}
          </div>

          <div className="campo">
            <label htmlFor="plazo">Plazo en meses *</label>
            <div className="stepper-plazo">
              <button
                type="button"
                className="btn sec"
                onClick={() => pasoPlazo(-1)}
                disabled={plazo === PLAZO_MINIMO}
                aria-label="Un mes menos"
              >
                −
              </button>
              <input
                id="plazo"
                inputMode="numeric"
                maxLength={2}
                value={v.plazo}
                placeholder="1 a 50"
                onChange={(e) => cambiar("plazo", e.target.value)}
                onBlur={() => {
                  // Un número fuera del rango se corrige al límite más cercano al salir del campo.
                  const n = Number(v.plazo);
                  if (v.plazo && Number.isInteger(n) && parsePlazo(v.plazo) === null) cambiar("plazo", String(acotarPlazo(n)));
                }}
                className={errores.plazo ? "invalido" : ""}
                aria-invalid={Boolean(errores.plazo)}
                autoComplete="off"
              />
              <button
                type="button"
                className="btn sec"
                onClick={() => pasoPlazo(1)}
                disabled={plazo === PLAZO_MAXIMO}
                aria-label="Un mes más"
              >
                +
              </button>
            </div>
            {errores.plazo ? (
              <span className="error">{errores.plazo}</span>
            ) : monto !== null && plazo !== null && monto < montoMinimoParaPlazo(plazo) ? (
              <span className="error">
                Para {plazo} meses el monto mínimo es {soles(montoMinimoParaPlazo(plazo))}.
              </span>
            ) : (
              <span className="ayuda">
                El cliente elige: de {PLAZO_MINIMO} a {PLAZO_MAXIMO} meses
              </span>
            )}
          </div>

          <div className="campo">
            <label htmlFor="fechaRegistro">Fecha de registro del préstamo *</label>
            <input
              id="fechaRegistro"
              type="date"
              value={v.fechaRegistro}
              onChange={(e) => cambiar("fechaRegistro", e.target.value)}
              className={errores.fechaRegistro ? "invalido" : ""}
              aria-invalid={Boolean(errores.fechaRegistro)}
            />
            {errores.fechaRegistro ? (
              <span className="error">{errores.fechaRegistro}</span>
            ) : (
              <span className="ayuda">Libre: puede ser de años atrás. Las cuotas vencen desde esta fecha.</span>
            )}
          </div>

          <div className="campo" style={{ gridColumn: "1 / -1" }}>
            <label htmlFor="finalidad">Finalidad del préstamo *</label>
            <input
              id="finalidad"
              maxLength={200}
              value={v.finalidad}
              onChange={(e) => cambiar("finalidad", e.target.value)}
              className={errores.finalidad ? "invalido" : ""}
              aria-invalid={Boolean(errores.finalidad)}
              autoComplete="off"
            />
            {errores.finalidad && <span className="error">{errores.finalidad}</span>}
          </div>

          <div className="campo" style={{ gridColumn: "1 / -1" }}>
            <label htmlFor="observaciones">Observaciones (opcional)</label>
            <textarea
              id="observaciones"
              rows={3}
              maxLength={500}
              value={v.observaciones}
              onChange={(e) => cambiar("observaciones", e.target.value)}
              className={errores.observaciones ? "invalido" : ""}
            />
            {errores.observaciones && <span className="error">{errores.observaciones}</span>}
          </div>
        </div>
        <p className="ayuda" style={{ marginBottom: 0 }}>
          Una vez creada, la solicitud no podrá ser modificada por el agente.
        </p>
      </div>

      {cronograma && (
        <div className="panel">
          <h2>Simulación del cronograma (referencial)</h2>
          <dl className="detalle">
            <div>
              <dt>Cuota mensual aprox.</dt>
              <dd>
                <strong>{soles(cronograma[0].total)}</strong>
              </dd>
            </div>
            <div>
              <dt>Total a pagar</dt>
              <dd>{soles(totalPagar)}</dd>
            </div>
            <div>
              <dt>Tasa mensual</dt>
              <dd>{(TASA_MENSUAL * 100).toFixed(2)}%</dd>
            </div>
          </dl>
          <details style={{ marginTop: 14 }}>
            <summary style={{ cursor: "pointer", fontWeight: 600 }}>Ver cronograma completo</summary>
            <div style={{ marginTop: 10 }}>
              <TablaCronograma cuotas={cronograma} />
            </div>
          </details>
          <p className="ayuda" style={{ marginBottom: 0 }}>
            Las cuotas vencen mes a mes desde la fecha de registro, también al aprobarse la solicitud.
          </p>
        </div>
      )}

      <div className="acciones">
        <button className="btn" type="submit" disabled={pending}>
          {pending ? "Creando…" : "Crear solicitud"}
        </button>
      </div>
    </form>
  );
}