"use server";

import { redirect } from "next/navigation";
import { withTransaction } from "@/lib/db";
import { usuarioActual } from "@/lib/session";
import { cerrarCajaTx, revisarCierreTx, type ResultadoCaja } from "@/lib/caja";

export type CajaResultado = Extract<ResultadoCaja, { ok: false }> | undefined;

export async function cerrarCaja(contado: string, observacion: string): Promise<CajaResultado> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  try {
    const r = await withTransaction((q) =>
      cerrarCajaTx(q, { id: user.id, rol: user.rol, agenciaId: user.agenciaId }, String(contado ?? ""), String(observacion ?? "")),
    );
    if (!r.ok) return r;
  } catch (err) {
    // Dos cierres a la vez: el segundo choca con la restricción de uno por día.
    if ((err as { code?: string }).code === "23505") return { ok: false, mensaje: "Su caja de hoy ya está cerrada." };
    console.error("cerrarCaja:", err);
    return { ok: false, mensaje: "No se pudo cerrar la caja por un error del sistema. Intente de nuevo." };
  }
  redirect("/caja?cerrada=1");
}

export async function revisarCierre(cierreId: number): Promise<CajaResultado> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!Number.isInteger(cierreId) || cierreId <= 0) return { ok: false, mensaje: "Cierre no válido." };
  try {
    const r = await withTransaction((q) =>
      revisarCierreTx(q, { id: user.id, rol: user.rol, agenciaId: user.agenciaId }, cierreId),
    );
    if (!r.ok) return r;
  } catch (err) {
    console.error("revisarCierre:", err);
    return { ok: false, mensaje: "No se pudo marcar el cierre como revisado. Intente de nuevo." };
  }
  redirect("/caja?revisado=1");
}
