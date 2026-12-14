"use client";

import { useState, useTransition } from "react";
import { enviarComprobanteCorreo } from "@/app/actions/comprobante";

export default function EnviarCorreoBtn({
  solicitudId,
  pagoId,
  correo,
  enviadoA,
  enviadoEn,
}: {
  solicitudId: number;
  pagoId: number;
  correo: string;
  enviadoA: string | null;
  enviadoEn: string | null;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [enviado, setEnviado] = useState<string | null>(
    enviadoA ? `Enviado a ${enviadoA}${enviadoEn ? ` el ${enviadoEn}` : ""}` : null,
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
      <button
        className="btn sec"
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await enviarComprobanteCorreo(solicitudId, pagoId);
            if (r.ok) setEnviado(`Enviado a ${r.correo}`);
            else setError(r.mensaje);
          })
        }
      >
        {pending ? "Enviando…" : enviado ? "Reenviar por correo" : "Enviar por correo"}
      </button>
      <small style={{ color: "var(--muted)" }}>{correo}</small>
      {enviado && !error && (
        <small role="status" style={{ color: "var(--ok, green)" }}>
          {enviado}
        </small>
      )}
      {error && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
