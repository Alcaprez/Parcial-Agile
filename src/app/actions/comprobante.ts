"use server";

import { redirect } from "next/navigation";
import { cargarComprobante } from "@/lib/comprobante";
import { enviarCorreoPago } from "@/lib/correo";
import { puedeEnviarComprobante } from "@/lib/correoComprobante";
import { usuarioActual } from "@/lib/session";

export type EnvioCorreoResultado = { ok: true; correo: string } | { ok: false; mensaje: string };

/** Envía (o reenvía) el comprobante de un pago al correo registrado del cliente. */
export async function enviarComprobanteCorreo(solicitudId: number, pagoId: number): Promise<EnvioCorreoResultado> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!Number.isInteger(solicitudId) || solicitudId <= 0 || !Number.isInteger(pagoId) || pagoId <= 0) {
    return { ok: false, mensaje: "Comprobante no válido." };
  }

  try {
    const c = await cargarComprobante(solicitudId, pagoId);
    if (!c) return { ok: false, mensaje: "El comprobante no existe." };
    if (!puedeEnviarComprobante(user, c.agenciaId)) {
      return { ok: false, mensaje: "Solo la sucursal del préstamo o el dueño pueden enviar este comprobante." };
    }
  } catch (err) {
    console.error("enviarComprobanteCorreo:", err);
    return { ok: false, mensaje: "No se pudo cargar el comprobante. Intente de nuevo." };
  }

  const r = await enviarCorreoPago(pagoId);
  return r.ok ? { ok: true, correo: r.correo } : { ok: false, mensaje: r.mensaje };
}
