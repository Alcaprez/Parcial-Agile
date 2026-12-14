import nodemailer from "nodemailer";
import { cargarComprobante } from "./comprobantePago";
import { armarCorreoPago, type DatosCorreoPago } from "./correoPago";
import { armarPdfPago } from "./comprobantePdf";

const g = globalThis as unknown as { __correoAvisado?: boolean };

/**
 * Envía al cliente el correo de confirmación de un pago ya registrado. Nunca lanza error: si falla o no
 * está configurado, el pago no se ve afectado.
 * - SMTP genérico (por ejemplo Brevo): SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS y CORREO_REMITENTE
 *   (un remitente verificado en el proveedor).
 * - Gmail: GMAIL_USER y GMAIL_APP_PASSWORD (contraseña de aplicación). Se usa si no hay SMTP_HOST.
 * Opcionales: CORREO_AVISO (copia oculta para la sucursal) y APP_URL / FLOW_APP_URL (enlace al comprobante).
 */
export async function notificarPago(pagoId: number): Promise<void> {
  try {
    const host = process.env.SMTP_HOST?.trim();
    const usuario = (host ? process.env.SMTP_USER : process.env.GMAIL_USER)?.trim();
    const clave = (host ? process.env.SMTP_PASS : process.env.GMAIL_APP_PASSWORD)?.replace(/\s+/g, "");
    // Con Gmail el remitente es la propia cuenta; con otro SMTP debe indicarse uno verificado.
    const remitente = process.env.CORREO_REMITENTE?.trim() || (host ? "" : usuario);
    if (!usuario || !clave || !remitente) {
      if (!g.__correoAvisado) {
        g.__correoAvisado = true;
        console.warn("[correo] Correo no configurado (SMTP_* + CORREO_REMITENTE, o GMAIL_*): no se envían correos de pago.");
      }
      return;
    }

    const c = await cargarComprobante(pagoId);
    if (!c || !c.correo) return;

    const base = (process.env.APP_URL || process.env.FLOW_APP_URL || "").trim().replace(/\/+$/, "");
    const datos: DatosCorreoPago = {
      comprobante: c.comprobante,
      cliente: c.cliente,
      solicitud: c.solicitud,
      agencia: c.agencia,
      cuotaNumero: c.numeroCuota,
      monto: c.monto,
      mora: c.moraCobrada,
      cuotaAplicada: c.abonoCuota,
      medio: c.medio,
      referencia: c.referencia,
      pagadoEn: c.pagadoEn,
      saldoCuota: c.saldoDespues,
      cuotaPagada: c.cuotaCancelada,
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

    const puerto = host ? Number(process.env.SMTP_PORT) || 587 : 465;
    const transporte = nodemailer.createTransport({
      host: host || "smtp.gmail.com",
      port: puerto,
      secure: puerto === 465,
      auth: { user: usuario, pass: clave },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    await transporte.sendMail({
      from: `"Algarrobo" <${remitente}>`,
      to: c.correo,
      bcc: process.env.CORREO_AVISO?.trim() || undefined,
      subject: mensaje.asunto,
      text: mensaje.texto,
      html: mensaje.html,
      attachments: pdf
        ? [{ filename: `${c.comprobante}.pdf`, content: Buffer.from(pdf), contentType: "application/pdf" }]
        : [],
    });
  } catch (err) {
    console.error("[correo] no se pudo enviar el correo del pago", pagoId, err);
  }
}
