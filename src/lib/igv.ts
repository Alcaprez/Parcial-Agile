// IGV que se suma a los cobros con Flow. Sin dependencias: se prueba con `npm test`.

/** Tasa del IGV en Perú (18 %). */
export const IGV_TASA = 0.18;
export const IGV_ETIQUETA = "IGV (18 %)";

/**
 * Suma el IGV a un monto en céntimos. El IGV se redondea al céntimo y el total es la suma exacta,
 * para que base + igv = total siempre cuadre (en la orden de Flow, en el webhook y en el comprobante).
 */
export function conIgvCentimos(baseCentimos: number): { base: number; igv: number; total: number } {
  const igv = Math.round(baseCentimos * IGV_TASA);
  return { base: baseCentimos, igv, total: baseCentimos + igv };
}
