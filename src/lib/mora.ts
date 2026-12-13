/**
 * Reglas de cobranza (funciones puras, sin acceso a BD, para poder probarlas).
 *
 * Fechas: siempre "YYYY-MM-DD" en hora de Lima. Dinero: se calcula en céntimos enteros.
 */

/** Mora diaria sobre el saldo atrasado de la cuota (1 % por día). */
export const TASA_MORA_DIARIA = 0.01;

/**
 * Para detener la mora, el pago debe bajar el saldo de la cuota al menos este porcentaje del saldo
 * que tenía justo antes de pagar (además de cubrir toda la mora acumulada).
 */
export const MINIMO_AMORTIZACION_PCT = 25;

/** ¿`aCuota` céntimos son suficientes para amortizar un saldo de `saldoAntes` céntimos? */
const alcanzaMinimo = (aCuota: number, saldoAntes: number) =>
  aCuota > 0 && aCuota * 100 >= saldoAntes * MINIMO_AMORTIZACION_PCT;

export type PagoCuota = { fecha: string; monto: number };

export type DeudaCuota = {
  /** Saldo de la cuota programada que aún no se paga (capital + interés), en soles. */
  saldo: number;
  /** Mora generada y todavía no pagada, en soles. */
  mora: number;
  /** saldo + mora: lo que hay que pagar hoy para dejar la cuota en cero. */
  deuda: number;
  /** Total pagado hasta hoy (mora + cuota), en soles. */
  pagado: number;
  /** Días en los que sí se cobró mora. */
  diasMora: number;
  /** Días calendario de atraso (hoy − vencimiento), 0 si no está vencida. */
  diasAtraso: number;
  pagada: boolean;
  /** true si este mes hubo una amortización de la cuota vencida: la mora está detenida hasta el 1.º del mes siguiente. */
  moraDetenida: boolean;
};

const aCentimos = (n: number) => Math.round(n * 100);
const aSoles = (c: number) => c / 100;

function parse(f: string): number {
  const [y, m, d] = f.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}
function fmt(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
const DIA = 86_400_000;

export function sumarDias(f: string, n: number): string {
  return fmt(parse(f) + n * DIA);
}
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((parse(hasta) - parse(desde)) / DIA);
}
const mismoMes = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7);

/**
 * Deuda de UNA cuota a la fecha `hoy`.
 *
 * - Desde el día siguiente al vencimiento y por cada día de atraso se suma 1 % del saldo
 *   pendiente de la cuota (mora simple, sin interés sobre la mora).
 * - Todo pago se aplica primero a la mora acumulada y luego al saldo de la cuota.
 * - Amortizar = pagar, después del vencimiento, TODA la mora acumulada y además al menos el 25 % del
 *   saldo que tenía la cuota justo antes de ese pago (cada pago se evalúa por separado). Si se amortiza, la mora deja de cobrarse desde el día siguiente al pago y hasta
 *   el último día de ese mes. El día 1 del mes siguiente la mora se vuelve a aplicar sobre el
 *   saldo que quede.
 * - Pagar solo la mora, una parte de ella o menos del 25 % del saldo NO es amortizar: la mora sigue
 *   corriendo. Así un pago simbólico (p. ej. S/ 1) no puede congelar la mora de todo el mes.
 * - Un pago hecho en la fecha de vencimiento o antes no detiene nada (todavía no hay mora).
 */
export function calcularDeuda(
  vencimiento: string,
  total: number,
  pagos: PagoCuota[],
  hoy: string,
): DeudaCuota {
  const ordenados = pagos
    .filter((p) => p.fecha <= hoy)
    .map((p) => ({ fecha: p.fecha, c: aCentimos(p.monto) }))
    .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));

  let saldo = aCentimos(total);
  // La mora se acumula exacta, en centésimas de céntimo (1 % de N céntimos = N centésimas), y se
  // redondea una sola vez sobre el total: así 10 días sobre S/ 3.69 son S/ 0.37 y no S/ 0.40.
  let moraExacta = 0;
  const moraCentimos = () => Math.round(moraExacta / 100);
  let pagado = 0;
  let diasMora = 0;
  let i = 0;

  /**
   * Aplica un pago (primero a la mora, luego al saldo). Devuelve cuánto bajó el saldo si el pago
   * cuenta como amortización (cubrió la mora y el mínimo del saldo); si no, 0.
   */
  const aplicar = (c: number): number => {
    const saldoAntes = saldo;
    pagado += c;
    const debida = moraCentimos();
    const aMora = Math.min(c, debida);
    // Si se cubre toda la mora, la fracción que dejó el redondeo también queda saldada.
    moraExacta = aMora === debida ? 0 : moraExacta - aMora * 100;
    const aSaldo = Math.min(c - aMora, saldo);
    saldo -= aSaldo;
    return alcanzaMinimo(aSaldo, saldoAntes) && moraCentimos() === 0 ? aSaldo : 0;
  };

  // Pagos hechos hasta el día del vencimiento (inclusive): solo reducen el saldo.
  while (i < ordenados.length && ordenados[i].fecha <= vencimiento) aplicar(ordenados[i++].c);

  // Días en que hubo amortización (pago tardío que cubrió la mora y bajó el saldo).
  const amortizaciones: string[] = [];
  const moraDetenidaEl = (dia: string) => amortizaciones.some((f) => f < dia && mismoMes(f, dia));

  const atraso = Math.max(0, diasEntre(vencimiento, hoy));
  for (let n = 1; n <= atraso; n++) {
    const dia = sumarDias(vencimiento, n);
    if (!moraDetenidaEl(dia) && saldo > 0) {
      moraExacta += saldo;
      diasMora++;
    }
    while (i < ordenados.length && ordenados[i].fecha === dia) {
      if (aplicar(ordenados[i++].c) > 0) amortizaciones.push(dia);
    }
  }

  const mora = moraCentimos();
  const pagada = saldo === 0 && mora === 0;
  const manana = sumarDias(hoy, 1);
  const moraDetenida = !pagada && atraso > 0 && moraDetenidaEl(manana) && mismoMes(hoy, manana);

  return {
    saldo: aSoles(saldo),
    mora: aSoles(mora),
    deuda: aSoles(saldo + mora),
    pagado: aSoles(pagado),
    diasMora,
    diasAtraso: atraso,
    pagada,
    moraDetenida,
  };
}

/* ---------------- Colores del listado ---------------- */

export type ColorCuota = "rojo" | "amarillo" | "verde" | "negro" | "ninguno";

/** Lunes y domingo (YYYY-MM-DD) de la semana de `hoy`. La semana va de lunes a domingo. */
export function semanaDe(hoy: string): { lunes: string; domingo: string } {
  const dow = new Date(parse(hoy)).getUTCDay(); // 0 = domingo
  const desdeLunes = (dow + 6) % 7;
  const lunes = sumarDias(hoy, -desdeLunes);
  return { lunes, domingo: sumarDias(lunes, 6) };
}

/**
 * Color de una cuota:
 *  - negro: ya está pagada (reemplaza a cualquier otro color);
 *  - rojo: moroso (venció antes de hoy y no está pagada);
 *  - amarillo: vence hoy;
 *  - verde: vence en lo que resta de la semana actual (mañana hasta el domingo);
 *  - ninguno: vence después de esta semana.
 */
export function colorCuota(vencimiento: string, pagada: boolean, hoy: string): ColorCuota {
  if (pagada) return "negro";
  if (vencimiento < hoy) return "rojo";
  if (vencimiento === hoy) return "amarillo";
  if (vencimiento <= semanaDe(hoy).domingo) return "verde";
  return "ninguno";
}

/* ---------------- Fechas del mes ---------------- */

/** Último día del mes de `f` (YYYY-MM-DD). */
export function finDeMes(f: string): string {
  const [y, m] = f.split("-").map(Number);
  return fmt(Date.UTC(y, m, 0));
}

/** Primer día del mes siguiente al de `f`. */
export function inicioMesSiguiente(f: string): string {
  return sumarDias(finDeMes(f), 1);
}

/* ---------------- Color del préstamo ---------------- */

/**
 * Color de la fila de un PRÉSTAMO (no de una sola cuota). Gana la situación más urgente:
 *  - rojo: alguna cuota venció antes de hoy y sigue sin pagar;
 *  - amarillo: la cuota pendiente más antigua vence hoy;
 *  - verde: vence de mañana al domingo de esta semana (aunque sea del mes siguiente);
 *  - negro: no queda nada pendiente este mes ni esta semana y ya se pagó una cuota de este mes
 *    (o se pagó este mes una cuota atrasada): el préstamo está al día;
 *  - ninguno: la cuota pendiente vence más adelante este mes.
 *
 * `pendienteVence` = vencimiento de la cuota pendiente más antigua (null si no queda ninguna:
 * préstamo cancelado, que se ve en negro al buscarlo).
 */
export function colorPrestamo(
  pendienteVence: string | null,
  pagoEsteMes: boolean,
  hoy: string,
): ColorCuota {
  if (pendienteVence === null) return "negro";
  const c = colorCuota(pendienteVence, false, hoy);
  if (c !== "ninguno") return c;
  if (pagoEsteMes && pendienteVence >= inicioMesSiguiente(hoy)) return "negro";
  return "ninguno";
}

/* ---------------- Mora después de un pago (para el comprobante) ---------------- */

export type MoraTrasPago =
  | { tipo: "detenida"; hasta: string; reanuda: string; saldo: number }
  | { tipo: "corre"; saldo: number }
  | null;

/**
 * Qué pasa con la mora de la cuota después de un pago, con `d` calculado con los pagos hasta ese
 * (inclusive) en `fecha`, la fecha del pago. null si la cuota quedó pagada o aún no estaba vencida.
 */
export function moraTrasPago(d: DeudaCuota, fecha: string): MoraTrasPago {
  if (d.pagada || d.diasAtraso === 0) return null;
  if (d.moraDetenida) {
    return { tipo: "detenida", hasta: finDeMes(fecha), reanuda: inicioMesSiguiente(fecha), saldo: d.saldo };
  }
  return { tipo: "corre", saldo: d.saldo };
}

/* ---------------- Vista previa de un pago ---------------- */

export type SimulacionPago = {
  /** Parte del pago que cubre mora, en soles. */
  aMora: number;
  /** Parte que baja el saldo de la cuota, en soles. */
  aCuota: number;
  moraRestante: number;
  saldoRestante: number;
  /** Con este pago la cuota queda en cero. */
  cancela: boolean;
  /** Amortiza: paga toda la mora acumulada y además al menos el 25 % del saldo de una cuota ya vencida. */
  amortiza: boolean;
  /** Si amortiza: último día sin mora (fin de este mes). null si hoy ya es fin de mes. */
  detenidaHasta: string | null;
  /** Si amortiza: día en que la mora se reanuda. */
  reanudaEl: string | null;
  /** Cuánto más hay que pagar para amortizar: la mora completa más el 25 % del saldo (0 si ya alcanza). */
  faltaParaAmortizar: number;
};

/**
 * Qué provocaría un pago de `monto` soles hoy sobre una cuota con `saldo`, `mora` y `diasAtraso`.
 * Usa las mismas reglas que `calcularDeuda`, para mostrarlas antes de cobrar.
 */
export function simularPago(
  deuda: { saldo: number; mora: number; diasAtraso: number },
  monto: number,
  hoy: string,
): SimulacionPago {
  const montoC = Math.max(0, aCentimos(monto));
  const moraC = aCentimos(deuda.mora);
  const saldoC = aCentimos(deuda.saldo);
  const aMoraC = Math.min(montoC, moraC);
  const aCuotaC = Math.min(montoC - aMoraC, saldoC);
  const moraRestC = moraC - aMoraC;
  const saldoRestC = saldoC - aCuotaC;
  const amortiza =
    deuda.diasAtraso > 0 && moraRestC === 0 && saldoRestC > 0 && alcanzaMinimo(aCuotaC, saldoC);
  const fin = finDeMes(hoy);
  const frena = amortiza && hoy < fin;
  return {
    aMora: aSoles(aMoraC),
    aCuota: aSoles(aCuotaC),
    moraRestante: aSoles(moraRestC),
    saldoRestante: aSoles(saldoRestC),
    cancela: moraRestC === 0 && saldoRestC === 0,
    amortiza,
    detenidaHasta: frena ? fin : null,
    reanudaEl: frena ? sumarDias(fin, 1) : null,
    faltaParaAmortizar: deuda.diasAtraso > 0 ? aSoles(Math.max(0, moraC + Math.ceil((saldoC * MINIMO_AMORTIZACION_PCT) / 100) - montoC)) : 0,
  };
}
