"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { marcarExcesoDevuelto } from "@/app/actions/yapes";

export default function DevueltoBtn({ avisoId }: { avisoId: number }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button
        className="btn sec"
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await marcarExcesoDevuelto(avisoId);
            if (r.ok) router.refresh();
            else setError(r.mensaje);
          })
        }
      >
        {pending ? "Guardando…" : "Marcar devuelto"}
      </button>
      {error && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
    </>
  );
}
