"use client";

import { useState, useTransition } from "react";
import { enviarComprobanteCorreo } from "@/app/actions/comprobante";
import { correoValido } from "@/lib/correoComprobante";

/**
 * Envío del recibo por correo. Al registrar el pago ya se envía solo al correo registrado del
 * cliente; aquí se ve a dónde se envió, se puede reenviar a ese correo o mandarlo a otro.
 */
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
  const [verOtro, setVerOtro] = useState(false);
  const [otro, setOtro] = useState("");

  function enviar(destino?: string) {
    if (destino !== undefined && !correoValido(destino)) {
      setError("Ingrese un correo válido (por ejemplo, nombre@gmail.com).");
      return;
    }
    start(async () => {
      setError(null);
      const r = await enviarComprobanteCorreo(solicitudId, pagoId, destino);
      if (r.ok) {
        setEnviado(`Enviado a ${r.correo}`);
        if (destino !== undefined) {
          setOtro("");
          setVerOtro(false);
        }
      } else setError(r.mensaje);
    });
  }

  return (
    <div className="envio-correo">
      <div className="fila">
        <button className="btn sec" type="button" disabled={pending} onClick={() => enviar()}>
          {pending && !verOtro ? "Enviando…" : enviado ? "Reenviar al correo registrado" : "Enviar al correo registrado"}
        </button>
        <button
          className="btn sec"
          type="button"
          disabled={pending}
          aria-expanded={verOtro}
          onClick={() => {
            setVerOtro((v) => !v);
            setError(null);
          }}
        >
          Enviar a otro correo
        </button>
      </div>
      <small style={{ color: "var(--muted)" }}>Correo registrado: {correo || "—"}</small>

      {verOtro && (
        <form
          className="fila"
          onSubmit={(e) => {
            e.preventDefault();
            enviar(otro.trim());
          }}
          noValidate
        >
          <label htmlFor="otro-correo" className="sr-only">
            Otro correo
          </label>
          <input
            id="otro-correo"
            type="email"
            inputMode="email"
            autoComplete="email"
            maxLength={254}
            placeholder="otro@correo.com"
            value={otro}
            onChange={(e) => {
              setOtro(e.target.value);
              if (error) setError(null);
            }}
            aria-invalid={Boolean(error)}
            autoFocus
          />
          <button className="btn" type="submit" disabled={pending || !otro.trim()}>
            {pending ? "Enviando…" : "Enviar"}
          </button>
        </form>
      )}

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
