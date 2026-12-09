"use client";

import { useState, useTransition } from "react";
import { enviarAJudicial } from "@/app/actions/judicial";

export default function JudicialBtn({ solicitudId, codigo }: { solicitudId: number; codigo: string }) {
  const [abierto, setAbierto] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function confirmar() {
    start(async () => {
      const r = await enviarAJudicial(solicitudId);
      if (r && !r.ok) {
        setAbierto(false);
        setMensaje(r.mensaje);
      }
    });
  }

  return (
    <>
      {mensaje && (
        <div className="aviso err" role="alert">
          {mensaje}
        </div>
      )}
      <button className="btn peligro" type="button" onClick={() => setAbierto(true)}>
        Enviar a vía judicial
      </button>
      {abierto && (
        <div className="modal-fondo" role="dialog" aria-modal="true" aria-labelledby="conf-jud">
          <div className="modal">
            <h2 id="conf-jud">Enviar {codigo} a vía judicial</h2>
            <p>El préstamo dejará de mostrarse en la lista inicial y solo aparecerá al buscarlo. ¿Desea continuar?</p>
            <div className="acciones">
              <button className="btn peligro" type="button" onClick={confirmar} disabled={pending}>
                {pending ? "Procesando…" : "Sí, enviar"}
              </button>
              <button className="btn sec" type="button" onClick={() => setAbierto(false)} disabled={pending}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}