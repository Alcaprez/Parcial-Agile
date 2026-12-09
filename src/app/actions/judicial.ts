"use server";

import { redirect } from "next/navigation";
import { withTransaction } from "@/lib/db";
import { usuarioActual } from "@/lib/session";
import { pasarAJudicialTx } from "@/lib/pagos";

export type JudicialResultado = { ok: false; mensaje: string } | undefined;

export async function enviarAJudicial(solicitudId: number): Promise<JudicialResultado> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!Number.isInteger(solicitudId) || solicitudId <= 0) return { ok: false, mensaje: "Préstamo no válido." };
  try {
    const r = await withTransaction((q) =>
      pasarAJudicialTx(q, { id: user.id, rol: user.rol, agenciaId: user.agenciaId }, solicitudId),
    );
    if (!r.ok) return r;
  } catch (err) {
    console.error("enviarAJudicial:", err);
    return { ok: false, mensaje: "No se pudo actualizar el préstamo. Intente de nuevo." };
  }
  redirect(`/prestamos/${solicitudId}?judicial=1`);
}