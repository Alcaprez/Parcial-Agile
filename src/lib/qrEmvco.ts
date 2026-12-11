// src/lib/qrEmvco.ts

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function parsearTlv(qr: string): Array<{ tag: string; valor: string }> {
  const campos: Array<{ tag: string; valor: string }> = [];
  let i = 0;
  while (i + 4 <= qr.length) {
    const tag = qr.slice(i, i + 2);
    const len = Number.parseInt(qr.slice(i + 2, i + 4), 10);
    if (Number.isNaN(len) || i + 4 + len > qr.length) break;
    const valor = qr.slice(i + 4, i + 4 + len);
    campos.push({ tag, valor });
    i += 4 + len;
  }
  return campos;
}

function serializarCampo(tag: string, valor: string): string {
  return `${tag}${String(valor.length).padStart(2, "0")}${valor}`;
}

/**
 * Si YAPE_QR_INYECTAR_MONTO="true" y el QR base es EMVCo (000201),
 * inyecta el Tag 54 (monto exacto) y recalcula el CRC16 (Tag 63).
 * Si Yape ignora o rechaza el QR modificado al probarlo con S/ 0.10,
 * pon YAPE_QR_INYECTAR_MONTO="false" y devuelve tu QR original intacto.
 */
export function construirPayloadQrYape(qrBase: string, montoCentimos: number): string {
  const limpio = qrBase.trim();
  const inyectar = process.env.YAPE_QR_INYECTAR_MONTO === "true";

  if (!inyectar || !limpio.startsWith("000201")) {
    return limpio;
  }

  const montoStr = (montoCentimos / 100).toFixed(2);
  const campos = parsearTlv(limpio).filter((c) => c.tag !== "54" && c.tag !== "63");

  // Opcional: algunos lectores esperan Tag 01 = "12" (dinámico), otros "11" (estático).
  // Prueba primero sin alterar el Tag 01; si no precarga, prueba cambiándolo a "12".
  campos.push({ tag: "54", valor: montoStr });

  const cuerpoSinCrc = campos.map((c) => serializarCampo(c.tag, c.valor)).join("") + "6304";
  return cuerpoSinCrc + crc16Ccitt(cuerpoSinCrc);
}