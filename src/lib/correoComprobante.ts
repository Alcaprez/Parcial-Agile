// Envío del comprobante por correo con la API HTTPS de Brevo (sin librerías: un fetch).
// Todo lo de aquí es puro o recibe el fetch por parámetro, para poder probarlo sin red.
import type { UsuarioLista } from "./consulta.ts";
import { encabezado, filasComprobante, NOTA_LEGAL, type DatosComprobante } from "./comprobanteVista.ts";

export const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

/** Correo razonable: algo@dominio.ext, sin espacios ni comas. */
export const CORREO_VALIDO = /^[^\s@,]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/i;

export function correoValido(correo: string): boolean {
  const c = correo.trim();
  return c.length <= 254 && CORREO_VALIDO.test(c);
}

/** Puede enviarlo quien cobra en la sucursal del préstamo (agente o administrador) y el dueño. */
export function puedeEnviarComprobante(user: UsuarioLista, agenciaIdPrestamo: number): boolean {
  if (user.rol === "dueno") return true;
  return (
    (user.rol === "agente" || user.rol === "administrador") &&
    user.agenciaId !== null &&
    user.agenciaId === agenciaIdPrestamo
  );
}

export type ConfigCorreo = { llave: string; remitente: string; nombre: string; url: string };

/**
 * Lee BREVO_API_KEY, CORREO_REMITENTE y, opcionales, CORREO_REMITENTE_NOMBRE y BREVO_API_URL
 * (esta última solo para pruebas locales contra un servidor simulado). Null si falta algo.
 */
export function leerConfigCorreo(env: Record<string, string | undefined>): ConfigCorreo | null {
  const llave = env.BREVO_API_KEY?.trim();
  const remitente = env.CORREO_REMITENTE?.trim();
  if (!llave || !remitente) return null;
  return {
    llave,
    remitente,
    nombre: env.CORREO_REMITENTE_NOMBRE?.trim() || "ALGARROBO",
    url: env.BREVO_API_URL?.trim() || BREVO_URL,
  };
}

export function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export type MensajeCorreo = { asunto: string; html: string; texto: string };

/** Arma el correo con el mismo contenido que el comprobante en pantalla. */
export function componerCorreo(d: DatosComprobante): MensajeCorreo {
  const cab = encabezado(d);
  const filas = filasComprobante(d);
  const e = escaparHtml;
  const celda = "padding:6px 8px;border-bottom:1px solid #e5e5e5;";

  const filasHtml = filas
    .map((f) =>
      f.tipo === "nota"
        ? `<tr><td colspan="2" style="${celda}font-size:13px;color:#444;">${e(f.texto)}</td></tr>`
        : `<tr${f.tipo === "total" ? ' style="font-weight:bold;background:#f3f3f3;"' : ""}>` +
          `<td style="${celda}">${e(f.etiqueta)}</td>` +
          `<td style="${celda}text-align:right;white-space:nowrap;">${e(f.valor)}</td></tr>`,
    )
    .join("");
  const detalleHtml = cab.detalle
    .map(
      (x) =>
        `<tr><td style="padding:3px 8px;color:#666;">${e(x.etiqueta)}</td>` +
        `<td style="padding:3px 8px;">${e(x.valor)}</td></tr>`,
    )
    .join("");

  const html = `<!DOCTYPE html><html lang="es"><body style="margin:0;padding:16px;background:#f6f6f6;font-family:Arial,Helvetica,sans-serif;color:#111;">
<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #ddd;border-radius:8px;padding:20px;">
<table width="100%" style="border-collapse:collapse;"><tr>
<td><div style="font-size:22px;font-weight:bold;">ALGARROBO</div><div style="font-size:13px;color:#666;">${e(cab.sucursal)}</div></td>
<td style="text-align:right;vertical-align:top;"><div style="font-weight:bold;">${e(d.comprobante)}</div><div style="font-size:13px;">${e(cab.fecha)}</div></td>
</tr></table>
<table width="100%" style="border-collapse:collapse;margin:14px 0;font-size:14px;">${detalleHtml}</table>
<table width="100%" style="border-collapse:collapse;font-size:14px;">${filasHtml}</table>
<p style="font-size:12px;color:#666;margin-top:16px;">Atendido por ${e(d.cajero)}.<br>${e(NOTA_LEGAL)}</p>
</div></body></html>`;

  const texto = [
    `ALGARROBO — ${cab.sucursal}`,
    `${d.comprobante} · ${cab.fecha}`,
    "",
    ...cab.detalle.map((x) => `${x.etiqueta}: ${x.valor}`),
    "",
    ...filas.map((f) => (f.tipo === "nota" ? f.texto : `${f.etiqueta}: ${f.valor}`)),
    "",
    `Atendido por ${d.cajero}.`,
    NOTA_LEGAL,
  ].join("\n");

  return { asunto: `Comprobante de pago ${d.comprobante} — ALGARROBO`, html, texto };
}

export type ResultadoEnvio = { ok: true; id: string | null } | { ok: false; mensaje: string };

type Pedir = (url: string, init: RequestInit) => Promise<Response>;

export async function enviarConBrevo(
  para: { correo: string; nombre?: string },
  mensaje: MensajeCorreo,
  config: ConfigCorreo,
  pedir: Pedir = fetch,
): Promise<ResultadoEnvio> {
  let respuesta: Response;
  try {
    respuesta = await pedir(config.url, {
      method: "POST",
      headers: { "api-key": config.llave, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: config.remitente, name: config.nombre },
        to: [para.nombre ? { email: para.correo, name: para.nombre } : { email: para.correo }],
        subject: mensaje.asunto,
        htmlContent: mensaje.html,
        textContent: mensaje.texto,
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return { ok: false, mensaje: "El servicio de correo no respondió. Intente de nuevo en unos minutos." };
  }
  const cuerpo = (await respuesta.json().catch(() => ({}))) as { messageId?: string; message?: string };
  if (respuesta.ok) return { ok: true, id: cuerpo.messageId ?? null };
  const detalle = cuerpo.message ?? `HTTP ${respuesta.status}`;
  if (respuesta.status === 401) return { ok: false, mensaje: `Brevo rechazó la llave configurada (${detalle}).` };
  return { ok: false, mensaje: `Brevo no aceptó el envío (${detalle}).` };
}
