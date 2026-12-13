"use client";

import { useState, useTransition } from "react";
import { revisarCierre } from "@/app/actions/caja";

export default function RevisarBtn({ cierreId }: { cierreId: number }) {
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <>
      <button
        className="btn sec"
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await revisarCierre(cierreId);
            if (r && !r.ok) setMensaje(r.mensaje);
          })
        }
      >
        {pending ? "Guardando…" : "Marcar revisado"}
      </button>
      {mensaje && <small className="error">{mensaje}</small>}
    </>
  );
}
