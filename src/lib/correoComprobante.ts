// Reglas del envío del comprobante por correo que no tocan la red ni la base de datos (se prueban con npm test).
import type { UsuarioLista } from "./consulta.ts";

/** Correo razonable: algo@dominio.ext, sin espacios ni comas. */
export const CORREO_VALIDO = /^[^\s@,]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/i;

export function correoValido(correo: string): boolean {
  const c = correo.trim();
  return c.length <= 254 && CORREO_VALIDO.test(c);
}

/** Puede reenviarlo quien cobra en la sucursal del préstamo (agente o administrador) y el dueño. */
export function puedeEnviarComprobante(user: UsuarioLista, agenciaIdPrestamo: number): boolean {
  if (user.rol === "dueno") return true;
  return (
    (user.rol === "agente" || user.rol === "administrador") &&
    user.agenciaId !== null &&
    user.agenciaId === agenciaIdPrestamo
  );
}

export type ConfigSmtp = {
  host: string;
  puerto: number;
  seguro: boolean;
  usuario: string;
  clave: string;
  remitente: string;
};

/**
 * Configuración del correo saliente. Null si falta algo.
 * - SMTP genérico (por ejemplo Brevo): SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS y CORREO_REMITENTE
 *   (un remitente verificado en el proveedor).
 * - Gmail: GMAIL_USER y GMAIL_APP_PASSWORD (contraseña de aplicación). Se usa si no hay SMTP_HOST.
 */
export function leerConfigSmtp(env: Record<string, string | undefined>): ConfigSmtp | null {
  const host = env.SMTP_HOST?.trim();
  const usuario = (host ? env.SMTP_USER : env.GMAIL_USER)?.trim();
  const clave = (host ? env.SMTP_PASS : env.GMAIL_APP_PASSWORD)?.replace(/\s+/g, "");
  // Con Gmail el remitente es la propia cuenta; con otro SMTP debe indicarse uno verificado.
  const remitente = env.CORREO_REMITENTE?.trim() || (host ? "" : usuario);
  if (!usuario || !clave || !remitente) return null;
  const puerto = host ? Number(env.SMTP_PORT) || 587 : 465;
  return { host: host || "smtp.gmail.com", puerto, seguro: puerto === 465, usuario, clave, remitente };
}
