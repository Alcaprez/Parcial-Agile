"use server";

import { redirect } from "next/navigation";
import { cargarComprobante } from "@/lib/comprobante";
import { enviarCorreoPago } from "@/lib/correo";
import { correoValido, puedeEnviarComprobante } from "@/lib/correoComprobante";
import { usuarioActual } from "@/lib/session";

export type EnvioCorreoResultado = { ok: true; correo: string } | { ok: false; mensaje: string };

/**
 * Envía (o reenvía) el comprobante de un pago. Sin `otroCorreo`, al correo registrado del cliente
 * (al registrar el pago ya se envía solo); con `otroCorreo`, a esa dirección.
 */
export async function enviarComprobanteCorreo(
  solicitudId: number,
  pagoId: number,
  otroCorreo?: string,
): Promise<EnvioCorreoResultado> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!Number.isInteger(solicitudId) || solicitudId <= 0 || !Number.isInteger(pagoId) || pagoId <= 0) {
    return { ok: false, mensaje: "Comprobante no válido." };
  }
  // Se valida en el servidor: no basta con que el formulario lo exija.
  const destino = otroCorreo === undefined || otroCorreo === null ? undefined : String(otroCorreo).trim();
  if (destino !== undefined && !correoValido(destino)) {
    return { ok: false, mensaje: "Ingrese un correo válido (por ejemplo, nombre@gmail.com)." };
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

  const r = await enviarCorreoPago(pagoId, destino);
  return r.ok ? { ok: true, correo: r.correo } : { ok: false, mensaje: r.mensaje };
}
