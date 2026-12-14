// Monto en letras para el recibo ("SON: CIENTO DIECIOCHO CON 00/100 SOLES"). Puro: se prueba con npm test.

const UNIDADES = [
  "", "UNO", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE",
  "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE", "DIECISÉIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE",
  "VEINTE", "VEINTIUNO", "VEINTIDÓS", "VEINTITRÉS", "VEINTICUATRO", "VEINTICINCO", "VEINTISÉIS", "VEINTISIETE",
  "VEINTIOCHO", "VEINTINUEVE",
];
const DECENAS = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
const CENTENAS = [
  "", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS",
  "OCHOCIENTOS", "NOVECIENTOS",
];

/** 0–999 en letras ("" para 0). */
function hastaMil(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "CIEN";
  const c = Math.floor(n / 100);
  const r = n % 100;
  let resto = "";
  if (r < 30) resto = UNIDADES[r];
  else {
    const d = Math.floor(r / 10);
    const u = r % 10;
    resto = u === 0 ? DECENAS[d] : `${DECENAS[d]} Y ${UNIDADES[u]}`;
  }
  return [CENTENAS[c], resto].filter(Boolean).join(" ");
}

/** Antes de "MIL" o "MILLONES", "UNO" se apocopa: "VEINTIÚN MIL", "UN MILLÓN". */
function apocopar(t: string): string {
  if (t === "UNO") return "UN";
  if (t.endsWith("VEINTIUNO")) return t.replace(/VEINTIUNO$/, "VEINTIÚN");
  return t.replace(/ UNO$/, " UN");
}

/** Entero (0 a 999 999 999) en letras. */
export function enteroEnLetras(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999_999_999) throw new RangeError("Monto fuera de rango");
  if (n === 0) return "CERO";
  const millones = Math.floor(n / 1_000_000);
  const miles = Math.floor((n % 1_000_000) / 1000);
  const resto = n % 1000;
  const partes: string[] = [];
  if (millones > 0) partes.push(millones === 1 ? "UN MILLÓN" : `${apocopar(hastaMil(millones))} MILLONES`);
  if (miles > 0) partes.push(miles === 1 ? "MIL" : `${apocopar(hastaMil(miles))} MIL`);
  if (resto > 0) partes.push(hastaMil(resto));
  return partes.join(" ");
}

/** Céntimos a "SON: CIENTO DIECIOCHO CON 00/100 SOLES". */
export function montoEnLetras(centimos: number): string {
  const c = Math.round(centimos);
  if (c < 0) throw new RangeError("Monto negativo");
  const enteros = Math.floor(c / 100);
  const cent = String(c % 100).padStart(2, "0");
  return `SON: ${enteroEnLetras(enteros)} CON ${cent}/100 SOLES`;
}
