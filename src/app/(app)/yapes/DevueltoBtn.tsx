"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { marcarExcesoDevuelto } from "@/app/actions/yapes";
import type { ErroresDevolucion } from "@/lib/devolucion";

/**
 * Registrar la devolución del exceso: cómo se devolvió (Yape, transferencia o efectivo),
 * el número de operación si fue digital y una nota opcional (p. ej. "al mismo número que yapeó").
 */
export default function DevueltoBtn({
  avisoId,
  monto,
  puedeEfectivo,
}: {
  avisoId: number;
  monto: string;
  puedeEfectivo: boolean;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [medio, setMedio] = useState("yape");
  const [referencia, setReferencia] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errores, setErrores] = useState<ErroresDevolucion>({});
  const [pending, start] = useTransition();

  if (!abierto) {
    return (
      <button className="btn sec" type="button" onClick={() => setAbierto(true)}>
        Registrar devolución
      </button>
    );
  }

  const digital = medio !== "efectivo";
  return (
    <form
      style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 240 }}
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setErrores({});
        start(async () => {
          const r = await marcarExcesoDevuelto(avisoId, medio, digital ? referencia : "", nota);
          if (r.ok) router.refresh();
          else {
            setError(r.mensaje);
            setErrores(r.errores ?? {});
          }
        });
      }}
    >
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", gap: 10, flexWrap: "wrap" }}>
        <legend style={{ fontSize: 13, marginBottom: 4 }}>¿Cómo devolvió {monto}?</legend>
        {(
          [
            ["yape", "Yape"],
            ["transferencia", "Transferencia"],
            ...(puedeEfectivo ? [["efectivo", "Efectivo (sale de mi caja)"]] : []),
          ] as [string, string][]
        ).map(([valor, etiqueta]) => (
          <label key={valor} style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input type="radio" name={`medio-${avisoId}`} value={valor} checked={medio === valor} onChange={() => setMedio(valor)} />
            {etiqueta}
          </label>
        ))}
      </fieldset>
      {errores.medio && <small className="error">{errores.medio}</small>}

      {digital && (
        <>
          <input
            aria-label="Número de operación de la devolución"
            placeholder="N.º de operación"
            value={referencia}
            onChange={(e) => setReferencia(e.target.value)}
            aria-invalid={Boolean(errores.referencia)}
          />
          {errores.referencia && <small className="error">{errores.referencia}</small>}
        </>
      )}
      <input
        aria-label="Nota de la devolución (opcional)"
        placeholder="Nota (opcional): a qué número o cuenta"
        value={nota}
        maxLength={300}
        onChange={(e) => setNota(e.target.value)}
      />
      {errores.nota && <small className="error">{errores.nota}</small>}

      <div style={{ display: "flex", gap: 6 }}>
        <button className="btn" type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar devolución"}
        </button>
        <button className="btn sec" type="button" disabled={pending} onClick={() => setAbierto(false)}>
          Cancelar
        </button>
      </div>
      {error && !Object.keys(errores).length && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
    </form>
  );
}
