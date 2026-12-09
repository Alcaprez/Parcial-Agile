"use server";

import { redirect } from "next/navigation";
import { query, withTransaction } from "@/lib/db";
import { usuarioActual } from "@/lib/session";
import { registrarPagoTx } from "@/lib/pagos";
import type { ErroresPago, PagoInput } from "@/lib/pagoValidacion";

export type PagoResultado = { ok: false; mensaje: string; errores?: ErroresPago } | undefined;

const CLAVE_RE = /^[A-Za-z0-9-]{16,64}$/;

export async function registrarPago(cuotaId: number, entrada: PagoInput, clave: string): Promise<PagoResultado> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!CLAVE_RE.test(String(clave))) return { ok: false, mensaje: "Solicitud no válida. Recargue la página." };

  let destino: string;
  try {
    const r = await withTransaction((q) =>
      registrarPagoTx(
        q,
        { id: user.id, rol: user.rol, agenciaId: user.agenciaId },
        Number(cuotaId),
        {
          monto: String(entrada?.monto ?? ""),
          medio: String(entrada?.medio ?? ""),
          referencia: String(entrada?.referencia ?? ""),
        },
        clave,
      ),
    );
    if (!r.ok) return r;
    destino = `/prestamos/${r.solicitudId}/comprobante/${r.pagoId}`;
  } catch (err) {
    // Mismo formulario enviado dos veces a la vez: el segundo choca con la clave única.
    if ((err as { code?: string }).code === "23505") {
      const p = await query<{ id: number; solicitud_id: number }>(
        "SELECT id, solicitud_id FROM pagos WHERE clave = $1",
        [clave],
      ).catch(() => []);
      if (p[0]) redirect(`/prestamos/${p[0].solicitud_id}/comprobante/${p[0].id}`);
    }
    console.error("registrarPago:", err);
    return { ok: false, mensaje: "No se pudo registrar el pago por un error del sistema. Verifique si ya quedó registrado antes de reintentar." };
  }
  redirect(destino);
}