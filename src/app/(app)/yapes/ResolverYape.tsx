"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { aplicarYape, descartarYape } from "@/app/actions/yapes";

export default function ResolverYape({ avisoId, puedeAplicar }: { avisoId: number; puedeAplicar: boolean }) {
  const router = useRouter();
  const [codigo, setCodigo] = useState("");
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
            onClick={() => correr(() => aplicarYape(avisoId, codigo))}
          >
            {pending ? "Aplicando…" : "Aplicar"}
          </button>
        </div>
      )}
      {descartando ? (
        <div style={{ display: "flex", gap: 6 }}>
          <input
            aria-label="Motivo para descartar"
            placeholder="Ej. Yape personal, no es de un préstamo"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
          />
          <button className="btn sec" type="button" disabled={pending} onClick={() => correr(() => descartarYape(avisoId, motivo))}>
            Descartar
          </button>
          <button className="btn sec" type="button" disabled={pending} onClick={() => setDescartando(false)}>
            Volver
          </button>
        </div>
      ) : (
        <button className="btn sec" type="button" disabled={pending} onClick={() => setDescartando(true)}>
          No es de un préstamo…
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
