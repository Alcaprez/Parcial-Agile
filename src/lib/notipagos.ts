// Avisos de NotiPagos (notipagos.net.pe): la app Android lee la notificación oficial de Yape y la
// reenvía firmada a nuestro webhook. Formato según su documentación (api_version 2026-11-16):
//   cabecera X-NotiPagos-Firma: t=<unix>,v1=<hex>   con v1 = HMAC-SHA256(secreto, "<t>.<cuerpo crudo>")
//   cuerpo { id, evento: "pago.recibido", prueba, data: { tipo, monto, moneda, hash_unico, codigo_seg, ... } }
// Todo es puro (sin red ni base de datos) para poder probarlo con npm test.
import crypto from "node:crypto";

/** Antigüedad máxima aceptada de la firma (la documentación pide rechazar más de 5 minutos). */
export const TOLERANCIA_FIRMA_SEG = 300;

export function verificarFirmaNotipagos(
  cabecera: string,
  cuerpoCrudo: string,
  secreto: string,
  ahoraSeg: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!secreto || !cabecera) return false;
  const partes = new Map<string, string>();
  for (const p of cabecera.split(",")) {
    const i = p.indexOf("=");
    if (i > 0) partes.set(p.slice(0, i).trim(), p.slice(i + 1).trim());
  }
  const t = partes.get("t") ?? "";
  const v1 = (partes.get("v1") ?? "").toLowerCase();
  if (!/^\d+$/.test(t) || !/^[0-9a-f]{64}$/.test(v1)) return false;
  if (Math.abs(ahoraSeg - Number(t)) > TOLERANCIA_FIRMA_SEG) return false;

  const esperada = crypto.createHmac("sha256", secreto).update(`${t}.${cuerpoCrudo}`).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(esperada), Buffer.from(v1));
}

export type EventoNotipagos =
  | { tipo: "prueba" }
  | { tipo: "ignorado"; motivo: string }
  | {
      tipo: "pago";
      montoCentimos: number;
      /** Referencia del pago (cumple 6–30 caracteres alfanuméricos o guiones); única por notificación. */
      referencia: string;
      remitente: string | null;
      /** Hora de la notificación en el celular (ISO 8601) o null si no vino. */
      fechaNotif: string | null;
    };

const texto = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** Traduce el cuerpo ya verificado. Solo concilia Yape en soles; lo demás se ignora sin error. */
export function interpretarEventoNotipagos(cuerpo: unknown): EventoNotipagos {
  if (!cuerpo || typeof cuerpo !== "object") return { tipo: "ignorado", motivo: "Cuerpo vacío" };
  const ev = cuerpo as Record<string, unknown>;
  if (ev.evento !== "pago.recibido") return { tipo: "ignorado", motivo: `Evento no manejado: ${texto(ev.evento)}` };
  if (ev.prueba === true) return { tipo: "prueba" };

  const data = (ev.data ?? {}) as Record<string, unknown>;
  if (texto(data.tipo).toLowerCase() !== "yape") return { tipo: "ignorado", motivo: "Solo se concilian pagos Yape" };
  if (data.moneda !== undefined && data.moneda !== "PEN") return { tipo: "ignorado", motivo: "Moneda distinta de PEN" };

  const monto = typeof data.monto === "number" ? data.monto : Number.parseFloat(texto(data.monto));
  if (!Number.isFinite(monto) || monto <= 0) return { tipo: "ignorado", motivo: "Monto inválido" };

  const hash = texto(data.hash_unico || data.id || ev.id).replace(/[^A-Za-z0-9]/g, "");
  if (hash.length < 6) return { tipo: "ignorado", motivo: "Aviso sin identificador único" };
  const codigo = texto(data.codigo_seg).replace(/[^0-9]/g, "").slice(0, 6);
  // NP-<código de seguridad de Yape>-<huella>: legible en el comprobante y única para no repetirlo.
  // En mayúsculas, igual que la guarda registrarPagoTx, para detectar avisos repetidos.
  const referencia = `NP-${codigo ? `${codigo}-` : ""}${hash}`.slice(0, 30).toUpperCase();

  const fecha = texto(data.fecha_notif);
  return {
    tipo: "pago",
    montoCentimos: Math.round(monto * 100),
    referencia,
    remitente: texto(data.remitente) || null,
    fechaNotif: fecha && !Number.isNaN(Date.parse(fecha)) ? fecha : null,
  };
}

/**
 * Proveedor del cobro por Yape. YAPE_PROVEEDOR=notipagos muestra el QR propio (YAPE_QR_BASE) y espera
 * el aviso de NotiPagos; "flow" (o vacío) usa Flow si está configurado, como hasta ahora.
 */
export function proveedorYape(env: Record<string, string | undefined>): "notipagos" | "flow" {
  return env.YAPE_PROVEEDOR?.trim().toLowerCase() === "notipagos" ? "notipagos" : "flow";
}

/**
 * Reparte un Yape entre la deuda de la cuota y el exceso (en céntimos). Nunca se registra más que la
 * deuda: lo que sobra se devuelve al cliente.
 */
export function repartirYape(montoC: number, deudaC: number): { aplicarC: number; excesoC: number } {
  const aplicarC = Math.max(0, Math.min(montoC, deudaC));
  return { aplicarC, excesoC: montoC - aplicarC };
}
