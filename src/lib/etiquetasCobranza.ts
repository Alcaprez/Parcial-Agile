import type { ColorCuota } from "./mora";

export const ETIQUETA_COLOR: Record<ColorCuota, string> = {
  rojo: "Moroso",
  amarillo: "Vence hoy",
  verde: "Vence esta semana",
  negro: "Pagada",
  ninguno: "Programada",
};

/** Texto de la columna Estado: un préstamo en vía judicial con mora se muestra como "Judicial". */
export const etiquetaEstado = (c: ColorCuota, estadoPrestamo: string): string =>
  c === "rojo" && estadoPrestamo === "Judicial" ? "Judicial" : ETIQUETA_COLOR[c];

/** Clase CSS de la fila; "ninguno" = sin color. */
export const claseFila = (c: ColorCuota): string | undefined => (c === "ninguno" ? undefined : `fila-${c}`);

export const fechaCorta = (v: string) => v.split("-").reverse().join("/");