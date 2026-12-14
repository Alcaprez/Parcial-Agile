// Devolución del exceso de un Yape: cómo se devolvió (medio), con qué operación y quién lo hizo.
// Puro (sin base de datos) para probarlo con npm test.
import type { UsuarioLista } from "./consulta.ts";
import { REFERENCIA_RE } from "./pagoValidacion.ts";

export const MEDIOS_DEVOLUCION = ["yape", "transferencia", "efectivo"] as const;
export type MedioDevolucion = (typeof MEDIOS_DEVOLUCION)[number];

export const ETIQUETA_DEVOLUCION: Record<MedioDevolucion, string> = {
  yape: "Yape",
  transferencia: "Transferencia",
  efectivo: "Efectivo",
};

export type ErroresDevolucion = Partial<Record<"medio" | "referencia" | "nota", string>>;

export type DevolucionValida = { medio: MedioDevolucion; referencia: string | null; nota: string | null };

export function validarDevolucion(
  medio: string,
  referencia: string,
  nota: string,
): { ok: true; datos: DevolucionValida } | { ok: false; errores: ErroresDevolucion } {
  const errores: ErroresDevolucion = {};
  const m = medio.trim().toLowerCase() as MedioDevolucion;
  if (!MEDIOS_DEVOLUCION.includes(m)) errores.medio = "Elija cómo se devolvió: Yape, transferencia o efectivo.";

  // Yape y transferencia dejan constancia con su número de operación; el efectivo, en la caja.
  const ref = referencia.trim().replace(/\s+/g, "").toUpperCase();
  if (m === "yape" || m === "transferencia") {
    if (!ref) errores.referencia = "Ingrese el número de operación de la devolución.";
    else if (!REFERENCIA_RE.test(ref)) errores.referencia = "El número de operación debe tener de 6 a 30 letras, números o guiones.";
  }
  const n = nota.trim();
  if (n.length > 300) errores.nota = "La nota no puede superar 300 caracteres.";

  if (Object.keys(errores).length > 0) return { ok: false, errores };
  return { ok: true, datos: { medio: m, referencia: m === "efectivo" ? null : ref, nota: n || null } };
}

/**
 * Quién puede registrar la devolución: el administrador de la sucursal del pago o el dueño.
 * En efectivo el dinero sale de una caja, así que solo puede quien tiene caja en esa sucursal (no el dueño).
 */
export function puedeDevolver(user: UsuarioLista, agenciaPago: number, medio: MedioDevolucion): string | null {
  const admin = user.rol === "administrador" && user.agenciaId === agenciaPago;
  if (!admin && user.rol !== "dueno") return "Solo el administrador de la sucursal o el dueño pueden registrar la devolución.";
  if (medio === "efectivo" && !admin) {
    return "En efectivo solo lo registra el administrador de la sucursal, porque sale de su caja.";
  }
  return null;
}

/** Texto para el comprobante y los listados: "Yape (op. 123456)". */
export function describirDevolucion(medio: string | null, referencia: string | null): string {
  const etiqueta = medio && medio in ETIQUETA_DEVOLUCION ? ETIQUETA_DEVOLUCION[medio as MedioDevolucion] : null;
  if (!etiqueta) return "";
  return referencia ? `${etiqueta} (op. ${referencia})` : etiqueta;
}
