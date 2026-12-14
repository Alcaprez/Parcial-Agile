// Devolución del exceso de un Yape, en tres pasos:
//   1. El cajero que hizo el cobro la SOLICITA (elige el medio: Yape, transferencia o efectivo).
//   2. El administrador de la sucursal (o el dueño) la APRUEBA o la rechaza con motivo.
//   3. Con la aprobación, el mismo cajero devuelve el dinero y REGISTRA la devolución
//      (n.º de operación si fue digital; si fue efectivo, sale de su caja de ese día).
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

export type EstadoDevolucion = "PENDIENTE" | "SOLICITADA" | "APROBADA" | "DEVUELTA";

export const ETIQUETA_ESTADO: Record<EstadoDevolucion, string> = {
  PENDIENTE: "Por solicitar",
  SOLICITADA: "Esperando aprobación",
  APROBADA: "Aprobada: falta devolver",
  DEVUELTA: "Devuelta",
};

/** El estado sale de qué pasos tienen fecha: devuelta > aprobada > solicitada > pendiente. */
export function estadoDevolucion(f: {
  solicitado_en: Date | string | null;
  aprobado_en: Date | string | null;
  devuelto_en: Date | string | null;
}): EstadoDevolucion {
  if (f.devuelto_en) return "DEVUELTA";
  if (f.aprobado_en) return "APROBADA";
  if (f.solicitado_en) return "SOLICITADA";
  return "PENDIENTE";
}

export type ErroresDevolucion = Partial<Record<"medio" | "referencia" | "nota" | "motivo", string>>;

/** Paso 1: el medio por el que se devolverá y una nota opcional (p. ej. "al mismo número que yapeó"). */
export function validarSolicitud(
  medio: string,
  nota: string,
): { ok: true; medio: MedioDevolucion; nota: string | null } | { ok: false; errores: ErroresDevolucion } {
  const errores: ErroresDevolucion = {};
  const m = medio.trim().toLowerCase() as MedioDevolucion;
  if (!MEDIOS_DEVOLUCION.includes(m)) errores.medio = "Elija cómo se devolverá: Yape, transferencia o efectivo.";
  const n = nota.trim();
  if (n.length > 300) errores.nota = "La nota no puede superar 300 caracteres.";
  if (Object.keys(errores).length > 0) return { ok: false, errores };
  return { ok: true, medio: m, nota: n || null };
}

/** Paso 3: Yape y transferencia dejan constancia con su n.º de operación; el efectivo, en la caja. */
export function validarRegistro(
  medio: MedioDevolucion,
  referencia: string,
): { ok: true; referencia: string | null } | { ok: false; errores: ErroresDevolucion } {
  if (medio === "efectivo") return { ok: true, referencia: null };
  const ref = referencia.trim().replace(/\s+/g, "").toUpperCase();
  if (!ref) return { ok: false, errores: { referencia: "Ingrese el número de operación de la devolución." } };
  if (!REFERENCIA_RE.test(ref)) {
    return { ok: false, errores: { referencia: "El número de operación debe tener de 6 a 30 letras, números o guiones." } };
  }
  return { ok: true, referencia: ref };
}

/** Solicitar y devolver: solo el cajero que hizo el cobro (agente o administrador con caja). */
export function puedeDevolver(user: UsuarioLista & { id: number }, cobradorId: number): string | null {
  if (user.rol === "dueno" || user.agenciaId === null) return "La devolución la hace el cajero que realizó el cobro.";
  if (user.id !== cobradorId) return "Solo el cajero que realizó el cobro puede hacer esta devolución.";
  return null;
}

/** Aprobar o rechazar: el administrador de la sucursal del pago o el dueño, nunca quien la solicitó. */
export function puedeAprobar(
  user: UsuarioLista & { id: number },
  solicitud: { solicitado_por: number; agencia_id: number },
): string | null {
  const admin = user.rol === "administrador" && user.agenciaId === solicitud.agencia_id;
  if (user.rol !== "dueno" && !admin) return "Solo el administrador de la sucursal o el dueño aprueban devoluciones.";
  if (solicitud.solicitado_por === user.id) return "No puede aprobar su propia devolución; la aprueba el dueño.";
  return null;
}

export function validarRechazo(motivo: string): string | null {
  return motivo.trim().length < 5 ? "Explique el motivo del rechazo (mínimo 5 caracteres)." : null;
}

/** Texto para el comprobante y los listados: "Yape (op. 123456)". */
export function describirDevolucion(medio: string | null, referencia: string | null): string {
  const etiqueta = medio && medio in ETIQUETA_DEVOLUCION ? ETIQUETA_DEVOLUCION[medio as MedioDevolucion] : null;
  if (!etiqueta) return "";
  return referencia ? `${etiqueta} (op. ${referencia})` : etiqueta;
}
