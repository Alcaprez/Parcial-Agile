// IGV (18 %) que se suma a todos los pagos. Sin dependencias: se prueba con `npm test`.
//
// Regla: a la deuda (mora + cuota) se aplica el monto "base"; el cliente paga base + IGV.
// El IGV no reduce la deuda.

/** Tasa del IGV en Perú (18 %). */
export const IGV_TASA = 0.18;
export const IGV_ETIQUETA = "IGV (18 %)";

/** IGV de un monto base en céntimos, redondeado al céntimo. */
export function igvDe(baseCentimos: number): number {
  return Math.round(baseCentimos * IGV_TASA);
}

/**
 * Suma el IGV a un monto en céntimos. El total es la suma exacta, para que base + igv = total siempre
 * cuadre (en la orden de Flow, en los avisos de pago, en la caja y en el comprobante).
 */
export function conIgvCentimos(baseCentimos: number): { base: number; igv: number; total: number } {
  const igv = igvDe(baseCentimos);
  return { base: baseCentimos, igv, total: baseCentimos + igv };
}

/**
 * Separa un total pagado (con IGV incluido) en base + IGV. La base es la mayor posible y el IGV es
 * lo que resta, así base + igv = total exacto (el IGV puede diferir en 1 céntimo del redondeo).
 */
export function separarIgv(totalCentimos: number): { base: number; igv: number } {
  if (totalCentimos <= 0) return { base: 0, igv: 0 };
  let base = Math.floor(totalCentimos / (1 + IGV_TASA));
  while (base + 1 + igvDe(base + 1) <= totalCentimos) base++;
  while (base > 0 && base + igvDe(base) > totalCentimos) base--;
  return { base, igv: totalCentimos - base };
}

/**
 * Reparte lo que llegó (Yape, transferencia) entre la deuda de la cuota, su IGV y el exceso a devolver.
 * - Si alcanza para toda la deuda + su IGV: se aplica la deuda y lo que sobra es exceso.
 * - Si no alcanza: es un pago parcial; se separa en base + IGV y no hay exceso.
 */
export function repartirConIgv(
  recibidoCentimos: number,
  deudaCentimos: number,
): { aplicarC: number; igvC: number; excesoC: number } {
  const completo = conIgvCentimos(deudaCentimos);
  if (recibidoCentimos >= completo.total) {
    return { aplicarC: deudaCentimos, igvC: completo.igv, excesoC: recibidoCentimos - completo.total };
  }
  const { base, igv } = separarIgv(Math.max(0, recibidoCentimos));
  return { aplicarC: base, igvC: igv, excesoC: 0 };
}
