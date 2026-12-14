"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { aplicarYape, descartarYape } from "@/app/actions/yapes";
import { aprobarConstancia, rechazarConstancia } from "@/app/actions/transferencias";

/** Resuelve un Yape sin asignar o, con tipo="constancia", una constancia de transferencia por verificar. */
export default function ResolverYape({
  avisoId,
  puedeAplicar,
  tipo = "yape",
  codigoInicial = "",
}: {
  avisoId: number;
  puedeAplicar: boolean;
  tipo?: "yape" | "constancia";
  codigoInicial?: string;
}) {
  const router = useRouter();
  const [codigo, setCodigo] = useState(codigoInicial);
  const aplicar = tipo === "constancia" ? aprobarConstancia : aplicarYape;
  const descartar = tipo === "constancia" ? rechazarConstancia : descartarYape;
  const [motivo, setMotivo] = useState("");
  const [descartando, setDescartando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function correr(accion: () => Promise<{ ok: boolean; mensaje?: string }>) {
    setError(null);
    start(async () => {
      const r = await accion();
      if (r.ok) router.refresh();
      else setError(r.mensaje ?? "No se pudo completar.");
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 220 }}>
      {puedeAplicar && !descartando && (
        <div style={{ display: "flex", gap: 6 }}>
          <input
            aria-label="Código del préstamo"
            placeholder="SOL-0046"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            style={{ width: 110 }}
          />
          <button
            className="btn"
            type="button"
            disabled={pending || !codigo.trim()}
            onClick={() => correr(() => aplicar(avisoId, codigo))}
          >
            {pending ? "Aplicando…" : tipo === "constancia" ? "Aprobar" : "Aplicar"}
          </button>
        </div>
      )}
      {descartando ? (
        <div style={{ display: "flex", gap: 6 }}>
          <input
            aria-label="Motivo para descartar"
            placeholder={tipo === "constancia" ? "Ej. No figura en el banco" : "Ej. Yape personal, no es de un préstamo"}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
          />
          <button className="btn sec" type="button" disabled={pending} onClick={() => correr(() => descartar(avisoId, motivo))}>
            {tipo === "constancia" ? "Rechazar" : "Descartar"}
          </button>
          <button className="btn sec" type="button" disabled={pending} onClick={() => setDescartando(false)}>
            Volver
          </button>
        </div>
      ) : (
        <button className="btn sec" type="button" disabled={pending} onClick={() => setDescartando(true)}>
          {tipo === "constancia" ? "Rechazar…" : "No es de un préstamo…"}
        </button>
      )}
      {error && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
