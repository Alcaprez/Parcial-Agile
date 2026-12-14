"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cancelarDevolucion, decidirDevolucion, registrarDevolucion, solicitarDevolucion } from "@/app/actions/yapes";
import type { ErroresDevolucion, EstadoDevolucion, MedioDevolucion } from "@/lib/devolucion";

type Resultado = { ok: true } | { ok: false; mensaje: string; errores?: ErroresDevolucion };

/**
 * Lo que puede hacer cada quien con un exceso, según el estado:
 *  - Por solicitar: el cajero que cobró elige el medio y la pide.
 *  - Esperando aprobación: el administrador de la sucursal (o el dueño) aprueba o rechaza con motivo.
 *  - Aprobada: el cajero devuelve el dinero y registra el n.º de operación (o confirma la salida en efectivo).
 */
export default function DevolucionAcciones({
  avisoId,
  monto,
  estado,
  medio,
  esCajero,
  apruebo,
  quienAprueba,
}: {
  avisoId: number;
  monto: string;
  estado: EstadoDevolucion;
  medio: MedioDevolucion | null;
  esCajero: boolean;
  apruebo: boolean;
  /** "el administrador", o "el dueño" si quien cobró es el administrador. */
  quienAprueba: string;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [medioElegido, setMedioElegido] = useState<MedioDevolucion>("yape");
  const [nota, setNota] = useState("");
  const [referencia, setReferencia] = useState("");
  const [motivo, setMotivo] = useState("");
  const [rechazando, setRechazando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errores, setErrores] = useState<ErroresDevolucion>({});
  const [pending, start] = useTransition();

  function correr(accion: () => Promise<Resultado>) {
    setError(null);
    setErrores({});
    start(async () => {
      const r = await accion();
      if (r.ok) {
        setAbierto(false);
        setRechazando(false);
        router.refresh();
      } else {
        setError(r.mensaje);
        setErrores(r.errores ?? {});
      }
    });
  }

  const mensajeError = error && !Object.keys(errores).length && (
    <small className="error" role="alert">
      {error}
    </small>
  );
  const cambiarMedio = (
    <button
      className="btn sec"
      type="button"
      disabled={pending}
      onClick={() => correr(() => cancelarDevolucion(avisoId))}
    >
      Cambiar medio
    </button>
  );
  const caja = { display: "flex", flexDirection: "column" as const, gap: 6, minWidth: 230 };
  const fila = { display: "flex", gap: 6 };

  // Paso 1: el cajero que cobró pide la devolución.
  if (estado === "PENDIENTE") {
    if (!esCajero) return <small>Debe solicitarla el cajero que cobró.</small>;
    if (!abierto) {
      return (
        <button className="btn sec" type="button" onClick={() => setAbierto(true)}>
          Solicitar devolución
        </button>
      );
    }
    return (
      <form
        style={caja}
        onSubmit={(e) => {
          e.preventDefault();
          correr(() => solicitarDevolucion(avisoId, medioElegido, nota));
        }}
      >
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", gap: 10, flexWrap: "wrap" }}>
          <legend style={{ fontSize: 13, marginBottom: 4 }}>¿Cómo devolverá {monto}?</legend>
          {(
            [
              ["yape", "Yape"],
              ["transferencia", "Transferencia"],
              ["efectivo", "Efectivo (sale de mi caja)"],
            ] as [MedioDevolucion, string][]
          ).map(([valor, etiqueta]) => (
            <label key={valor} style={{ display: "flex", gap: 4, alignItems: "center" }}>
              <input
                type="radio"
                name={`medio-${avisoId}`}
                value={valor}
                checked={medioElegido === valor}
                onChange={() => setMedioElegido(valor)}
              />
              {etiqueta}
            </label>
          ))}
        </fieldset>
        {errores.medio && <small className="error">{errores.medio}</small>}
        <input
          aria-label="Nota para el administrador (opcional)"
          placeholder="Nota (opcional): a qué número o cuenta"
          value={nota}
          maxLength={300}
          onChange={(e) => setNota(e.target.value)}
        />
        {errores.nota && <small className="error">{errores.nota}</small>}
        <div style={fila}>
          <button className="btn" type="submit" disabled={pending}>
            {pending ? "Enviando…" : "Pedir aprobación"}
          </button>
          <button className="btn sec" type="button" disabled={pending} onClick={() => setAbierto(false)}>
            Cancelar
          </button>
        </div>
        {mensajeError}
      </form>
    );
  }

  // Paso 2: el administrador (o el dueño) decide.
  if (estado === "SOLICITADA") {
    if (!apruebo) {
      return (
        <div style={caja}>
          <small>Esperando que {quienAprueba} la apruebe.</small>
          {esCajero && cambiarMedio}
          {mensajeError}
        </div>
      );
    }
    return (
      <div style={caja}>
        {rechazando ? (
          <>
            <input
              aria-label="Motivo del rechazo"
              placeholder="Motivo del rechazo"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              aria-invalid={Boolean(errores.motivo)}
            />
            {errores.motivo && <small className="error">{errores.motivo}</small>}
            <div style={fila}>
              <button
                className="btn sec"
                type="button"
                disabled={pending}
                onClick={() => correr(() => decidirDevolucion(avisoId, false, motivo))}
              >
                Rechazar
              </button>
              <button className="btn sec" type="button" disabled={pending} onClick={() => setRechazando(false)}>
                Volver
              </button>
            </div>
          </>
        ) : (
          <div style={fila}>
            <button
              className="btn"
              type="button"
              disabled={pending}
              onClick={() => correr(() => decidirDevolucion(avisoId, true, ""))}
            >
              {pending ? "Guardando…" : "Aprobar"}
            </button>
            <button className="btn sec" type="button" disabled={pending} onClick={() => setRechazando(true)}>
              Rechazar…
            </button>
          </div>
        )}
        {mensajeError}
      </div>
    );
  }

  // Paso 3: con la aprobación, el cajero devuelve el dinero y lo registra.
  if (estado === "APROBADA") {
    if (!esCajero) return <small>Aprobada; falta que el cajero devuelva el dinero.</small>;
    const digital = medio !== "efectivo";
    return (
      <form
        style={caja}
        onSubmit={(e) => {
          e.preventDefault();
          correr(() => registrarDevolucion(avisoId, digital ? referencia : ""));
        }}
      >
        {digital ? (
          <>
            <small>
              Devuelva {monto} por {medio === "yape" ? "Yape" : "transferencia"} y anote la operación.
            </small>
            <input
              aria-label="Número de operación de la devolución"
              placeholder="N.º de operación"
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
              aria-invalid={Boolean(errores.referencia)}
            />
            {errores.referencia && <small className="error">{errores.referencia}</small>}
          </>
        ) : (
          <small>Entregue {monto} en efectivo; saldrá de su caja de hoy.</small>
        )}
        <div style={fila}>
          <button className="btn" type="submit" disabled={pending}>
            {pending ? "Guardando…" : "Ya lo devolví"}
          </button>
          {cambiarMedio}
        </div>
        {mensajeError}
      </form>
    );
  }

  return null;
}
