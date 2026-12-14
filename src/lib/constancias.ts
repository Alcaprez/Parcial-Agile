// Constancia de transferencia reenviada por el cliente: lo que llega del script de Gmail.
// Puro (sin base de datos) para probarlo con npm test.

export type Constancia = {
  montoCentimos: number;
  /** Banco + n.º de operación: identifica la transferencia y no se puede usar dos veces. */
  referencia: string;
  banco: string | null;
  fechaTexto: string | null;
  reenviadaPor: string | null;
};

const texto = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
};

/** Valida el cuerpo que manda el script: { monto, operacion, banco?, fecha?, de? }. */
export function interpretarConstancia(cuerpo: unknown): { ok: true; constancia: Constancia } | { ok: false; motivo: string } {
  const d = (cuerpo ?? {}) as Record<string, unknown>;
  const montoTxt = typeof d.monto === "number" ? String(d.monto) : String(d.monto ?? "");
  const limpio = montoTxt.replace(/[^\d.,]/g, "").replace(/,(?=\d{3}\b)/g, "").replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(limpio)) return { ok: false, motivo: "Monto no válido" };
  const montoCentimos = Math.round(Number(limpio) * 100);
  if (montoCentimos <= 0) return { ok: false, motivo: "Monto no válido" };

  // "Nro. 0012-345", "N° 12345" y "0012345" son la misma operación: se quitan prefijos, espacios y guiones.
  const operacion = String(d.operacion ?? "")
    .toUpperCase()
    .replace(/^\s*(?:(?:NRO|NUM(?:ERO)?|NO|OP(?:ERACION|ERACIÓN)?)\b|N(?=[^A-Z0-9]))[^A-Z0-9]*/, "")
    .replace(/[^A-Z0-9]/g, "");
  if (operacion.length < 4) return { ok: false, motivo: "Falta el número de operación" };
  const banco = texto(d.banco, 30);
  const prefijo = (banco ?? "TRF").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 10) || "TRF";
  const referencia = `${prefijo}-${operacion}`.slice(0, 30);

  return {
    ok: true,
    constancia: {
      montoCentimos,
      referencia,
      banco,
      fechaTexto: texto(d.fecha, 60),
      reenviadaPor: texto(d.de, 120),
    },
  };
}
