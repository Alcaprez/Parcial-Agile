import nodemailer from "nodemailer";
import { query } from "./db";
import { cargarComprobante } from "./comprobantePago";
import { correoValido, leerConfigSmtp } from "./correoComprobante";
import { armarCorreoPago, type DatosCorreoPago } from "./correoPago";
import { armarPdfPago } from "./comprobantePdf";

const g = globalThis as unknown as { __correoAvisado?: boolean };

export type ResultadoCorreoPago =
  | { ok: true; correo: string }
  | { ok: false; motivo: "no_configurado" | "sin_correo" | "error"; mensaje: string };

/**
 * Envía el correo de un pago ya registrado (con el comprobante en PDF) y guarda a quién y cuándo se
 * envió. Va al correo registrado del cliente o, si se indica `otroCorreo`, a esa dirección (sin cambiar
 * la ficha del cliente). Nunca lanza error: devuelve el resultado para que quien llama decida qué mostrar.
 * Opcionales: CORREO_AVISO (copia oculta para la sucursal) y APP_URL / FLOW_APP_URL (enlace al comprobante).
 */
export async function enviarCorreoPago(pagoId: number, otroCorreo?: string): Promise<ResultadoCorreoPago> {
  try {
    const config = leerConfigSmtp(process.env);
    if (!config) {
      return {
        ok: false,
        motivo: "no_configurado",
        mensaje: "El envío por correo aún no está configurado (SMTP_* y CORREO_REMITENTE, o GMAIL_*).",
      };
    }

    const c = await cargarComprobante(pagoId);
    if (!c) return { ok: false, motivo: "error", mensaje: "El comprobante no existe." };
    const aOtro = otroCorreo !== undefined;
    const correo = (aOtro ? otroCorreo : c.correo).trim();
    if (!correoValido(correo)) {
      return {
        ok: false,
        motivo: "sin_correo",
        mensaje: aOtro
          ? "Ingrese un correo válido (por ejemplo, nombre@gmail.com)."
          : "El correo registrado del cliente no es válido. Envíelo a otro correo o actualícelo en la ficha del cliente.",
      };
    }

    const base = (process.env.APP_URL || process.env.FLOW_APP_URL || "").trim().replace(/\/+$/, "");
    const datos: DatosCorreoPago = {
      comprobante: c.comprobante,
      cliente: c.cliente,
      solicitud: c.solicitud,
      agencia: c.agencia,
      cuotaNumero: c.numeroCuota,
      monto: c.monto,
      igv: c.igv ?? 0,
      mora: c.moraCobrada,
      cuotaAplicada: c.abonoCuota,
      medio: c.medio,
      referencia: c.referencia,
      pagadoEn: c.pagadoEn,
      saldoCuota: c.saldoDespues,
      cuotaPagada: c.cuotaCancelada,
      yapeRecibido: c.yapeRecibido ?? null,
      exceso: c.exceso ?? 0,
      urlComprobante: base ? `${base}/prestamos/${c.solicitudId}/comprobante/${c.pagoId}` : null,
    };

    // El PDF es un extra: si no se puede generar, el correo sale igual sin adjunto.
    let pdf: Uint8Array | null = null;
    try {
      pdf = await armarPdfPago(c);
    } catch (err) {
      console.error("[correo] no se pudo generar el PDF del pago", pagoId, err);
    }
    const mensaje = armarCorreoPago({ ...datos, conPdf: pdf !== null });

    const transporte = nodemailer.createTransport({
      host: config.host,
      port: config.puerto,
      secure: config.seguro,
      auth: { user: config.usuario, pass: config.clave },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    await transporte.sendMail({
      from: `"Algarrobo" <${config.remitente}>`,
      to: correo,
      bcc: process.env.CORREO_AVISO?.trim() || undefined,
      subject: mensaje.asunto,
      text: mensaje.texto,
      html: mensaje.html,
      attachments: pdf
        ? [{ filename: `${c.comprobante}.pdf`, content: Buffer.from(pdf), contentType: "application/pdf" }]
        : [],
    });

    await query("UPDATE pagos SET correo_enviado_a = $1, correo_enviado_en = now() WHERE id = $2", [correo, pagoId]);
    return { ok: true, correo };
  } catch (err) {
    console.error("[correo] no se pudo enviar el correo del pago", pagoId, err);
    return { ok: false, motivo: "error", mensaje: "No se pudo enviar el correo. Intente de nuevo en unos minutos." };
  }
}

/** Aviso automático tras registrar un pago: si falla o no está configurado, solo queda en el log. */
export async function notificarPago(pagoId: number): Promise<void> {
  const r = await enviarCorreoPago(pagoId);
  if (r.ok) return;
  if (r.motivo === "no_configurado") {
    if (!g.__correoAvisado) {
      g.__correoAvisado = true;
      console.warn("[correo]", r.mensaje, "No se envían correos de pago.");
    }
  } else if (r.motivo === "sin_correo") {
    console.warn("[correo] pago", pagoId, r.mensaje);
  }
}
