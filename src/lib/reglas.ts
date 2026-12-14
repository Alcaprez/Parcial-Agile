import type { Errores } from "./validators";
import { soles } from "./formato.ts";

export const LIMITE_CLIENTE = 10000;

/** Tasa de interés mensual. AJUSTAR con el negocio (0.03 = 3% mensual). */
export const TASA_MENSUAL = 0.03;

/** Plazo en meses que el cliente elige y el agente registra: cualquier número entero en este rango. */
export const PLAZO_MINIMO = 1;
export const PLAZO_MAXIMO = 50;

/**
 * Capital mínimo por mes (S/ 1): el monto debe ser al menos el plazo en soles. Así ninguna cuota
 * del cronograma sale en S/ 0.00 ni casi sin amortizar (p. ej. S/ 1 a 50 meses).
 */
export const CAPITAL_MINIMO_MES = 1;

/** Plazo escrito por el agente → número de meses, o null si no es un entero de 1 a 50. */
export function parsePlazo(s: string): number | null {
  const t = s.trim();
  if (!/^\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n >= PLAZO_MINIMO && n <= PLAZO_MAXIMO ? n : null;
}

/** Ajusta un plazo al rango permitido (para los botones − / +). */
export function acotarPlazo(n: number): number {
  if (!Number.isFinite(n)) return PLAZO_MINIMO;
  return Math.min(PLAZO_MAXIMO, Math.max(PLAZO_MINIMO, Math.trunc(n)));
}

/** Monto mínimo para un plazo: S/ 1 de capital por mes. */
export function montoMinimoParaPlazo(plazo: number): number {
  return plazo * CAPITAL_MINIMO_MES;
}

export type SolicitudInput = {
  monto: string;
  plazo: string;
  /** Fecha de registro del préstamo (YYYY-MM-DD): libre, puede ser de hace años. El cronograma parte de ella. */
  fechaRegistro: string;
  finalidad: string;
  observaciones: string;
};

export const solicitudVacia: SolicitudInput = {
  monto: "",
  plazo: "",
  fechaRegistro: "",
  finalidad: "",
  observaciones: "",
};

/**
 * Fecha de registro → "YYYY-MM-DD" si es una fecha real del calendario, o null. No hay más límites:
 * puede ser pasada (años atrás) o futura. Solo se exige año de 4 cifras (desde el 1000).
 */
export function parseFechaRegistro(s: string): string | null {
  const t = s.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return null;
  const [y, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1000 || mes < 1 || mes > 12 || d < 1) return null;
  const ultimo = new Date(Date.UTC(y, mes, 0)).getUTCDate();
  return d <= ultimo ? t : null;
}

export function parseMonto(s: string): number | null {
  const t = s.trim().replace(",", ".");
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 ? n : null;
}

export function normalizarSolicitud(i: SolicitudInput): SolicitudInput {
  const t = (s: string) => s.trim().replace(/\s+/g, " ");
  return {
    monto: t(i.monto),
    plazo: t(i.plazo),
    fechaRegistro: t(i.fechaRegistro ?? ""),
    finalidad: t(i.finalidad),
    observaciones: i.observaciones.trim(),
  };
}

export function validarSolicitud(raw: SolicitudInput, disponible?: number): Errores {
  const i = normalizarSolicitud(raw);
  const e: Errores = {};

  const monto = parseMonto(i.monto);
  if (!i.monto) e.monto = "El monto es obligatorio.";
  else if (monto === null)
    e.monto = "Ingrese un monto válido en soles, mayor a S/ 0 (máximo 2 decimales).";
  else if (monto > LIMITE_CLIENTE)
    e.monto = `El monto no puede superar ${soles(LIMITE_CLIENTE)}.`;
  else if (disponible !== undefined && monto > disponible)
    e.monto = `El monto supera el límite disponible del cliente (${soles(disponible)}).`;

  const plazo = parsePlazo(i.plazo);
  if (!i.plazo) e.plazo = "Indique en cuántos meses pagará el cliente.";
  else if (!/^\d+$/.test(i.plazo)) e.plazo = "El plazo debe ser un número entero de meses.";
  else if (plazo === null)
    e.plazo = `El plazo debe estar entre ${PLAZO_MINIMO} y ${PLAZO_MAXIMO} meses.`;
  else if (!e.monto && monto !== null && monto < montoMinimoParaPlazo(plazo))
    e.plazo = `Para ${plazo} meses el monto mínimo es ${soles(montoMinimoParaPlazo(plazo))} (al menos S/ 1 de capital por mes).`;

  if (!i.fechaRegistro) e.fechaRegistro = "Indique la fecha de registro del préstamo.";
  else if (parseFechaRegistro(i.fechaRegistro) === null) e.fechaRegistro = "Ingrese una fecha válida.";

  if (!i.finalidad) e.finalidad = "La finalidad del préstamo es obligatoria.";
  else if (i.finalidad.length < 5 || i.finalidad.length > 200)
    e.finalidad = "La finalidad debe tener entre 5 y 200 caracteres.";

  if (i.observaciones.length > 500)
    e.observaciones = "Las observaciones no pueden superar 500 caracteres.";

  return e;
}