export type MedioPago = "efectivo" | "yape" | "transferencia";

export const MEDIOS_PAGO: { valor: MedioPago; etiqueta: string }[] = [
  { valor: "efectivo", etiqueta: "Efectivo" },
  { valor: "yape", etiqueta: "Yape" },
  { valor: "transferencia", etiqueta: "Transferencia" },
];

export const ETIQUETA_MEDIO: Record<string, string> = {
  efectivo: "Efectivo",
  yape: "Yape",
  transferencia: "Transferencia",
};

export type PagoInput = { monto: string; medio: string; referencia: string };
export type ErroresPago = Partial<Record<"monto" | "medio" | "referencia" | "montoRecibido", string>>;

/** Monto en soles con hasta 2 decimales (acepta coma). Devuelve céntimos o null. */
export function parseMontoCentimos(s: string): number | null {
  const t = s.trim().replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  const c = Math.round(Number(t) * 100);
  return c > 0 ? c : null;
}

/** N.º de operación (Yape / transferencia): 6 a 30 letras, números o guiones. */
export const REFERENCIA_RE = /^[A-Za-z0-9-]{6,30}$/;

export function normalizarPago(i: PagoInput): PagoInput {
  return {
    monto: i.monto.trim(),
    medio: i.medio.trim().toLowerCase(),
    referencia: i.referencia.trim().replace(/\s+/g, "").toUpperCase(),
  };
}

export function validarPago(raw: PagoInput, deudaCentimos?: number): ErroresPago {
  const i = normalizarPago(raw);
  const e: ErroresPago = {};

  const c = parseMontoCentimos(i.monto);
  if (!i.monto) e.monto = "El monto es obligatorio.";
  else if (c === null) e.monto = "Ingrese un monto válido en soles, mayor a S/ 0 (máximo 2 decimales).";
  else if (deudaCentimos !== undefined && c > deudaCentimos)
    e.monto = `El monto supera la deuda de la cuota (S/ ${(deudaCentimos / 100).toFixed(2)}).`;

  if (!MEDIOS_PAGO.some((m) => m.valor === i.medio)) e.medio = "Seleccione el medio de pago.";
  else if (i.medio !== "efectivo") {
    if (!i.referencia) e.referencia = "Ingrese el número de operación.";
    else if (!REFERENCIA_RE.test(i.referencia))
      e.referencia = "El número de operación debe tener de 6 a 30 letras, números o guiones.";
  }
  return e;
}

/**
 * Efectivo: lo recibido en ventanilla es opcional, pero si se escribe debe cubrir el pago.
 * Devuelve el error o null.
 */
export function errorEfectivoRecibido(recibido: string, monto: string): string | null {
  if (!recibido.trim()) return null;
  const r = parseMontoCentimos(recibido);
  if (r === null) return "Ingrese un monto recibido válido.";
  const m = parseMontoCentimos(monto);
  if (m !== null && r < m) return "El monto recibido no puede ser menor al monto a pagar.";
  return null;
}

/**
 * Cobro por Yape o transferencia confirmado a mano: quien cobra debe escribir cuánto figura en la
 * cuenta, y tiene que coincidir al céntimo con lo que se va a registrar. Devuelve el error o null.
 */
export function errorMontoRecibido(montoRecibido: string, monto: string): string | null {
  const recibido = parseMontoCentimos(montoRecibido);
  if (recibido === null) return "Escriba el monto que figura en su cuenta.";
  if (recibido !== parseMontoCentimos(monto)) {
    return "El monto recibido no coincide con el cobro. Si el cliente envió otro importe, cierre y genere el cobro por ese monto.";
  }
  return null;
}
