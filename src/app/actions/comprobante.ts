"use server";

import { redirect } from "next/navigation";
import { query } from "@/lib/db";
import { cargarComprobante } from "@/lib/comprobante";
import {
  componerCorreo,
  correoValido,
  enviarConBrevo,
  leerConfigCorreo,
  puedeEnviarComprobante,
} from "@/lib/correoComprobante";
import { usuarioActual } from "@/lib/session";

export type EnvioCorreoResultado = { ok: true; correo: string } | { ok: false; mensaje: string };

/** Envía el comprobante de un pago al correo registrado del cliente. */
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

    const correo = c.correoCliente.trim();
    if (!correoValido(correo)) {
      return { ok: false, mensaje: "El correo registrado del cliente no es válido. Actualícelo en la ficha del cliente." };
    }

    const config = leerConfigCorreo(process.env);
    if (!config) {
      return {
        ok: false,
        mensaje: "El envío por correo aún no está configurado (faltan BREVO_API_KEY y CORREO_REMITENTE).",
      };
    }

    const r = await enviarConBrevo({ correo, nombre: c.datos.cliente }, componerCorreo(c.datos), config);
    if (!r.ok) {
      console.error("enviarComprobanteCorreo:", r.mensaje);
      return { ok: false, mensaje: `No se pudo enviar el correo. ${r.mensaje}` };
    }

    await query("UPDATE pagos SET correo_enviado_a = $1, correo_enviado_en = now() WHERE id = $2", [correo, pagoId]);
    return { ok: true, correo };
  } catch (err) {
    console.error("enviarComprobanteCorreo:", err);
    return { ok: false, mensaje: "No se pudo enviar el correo por un error del sistema. Intente de nuevo." };
  }
}
