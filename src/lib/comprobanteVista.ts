// Contenido del comprobante (sin base de datos), compartido por la pantalla y el correo:
// así lo que el cliente recibe por correo es exactamente lo que el cajero ve e imprime.
import { fechaCorta } from "./etiquetasCobranza.ts";
import { fechaLima, soles } from "./formato.ts";
import type { MoraTrasPago } from "./mora.ts";
import { ETIQUETA_MEDIO } from "./pagoValidacion.ts";
import { IGV_ETIQUETA } from "./igv.ts";
import { montoEnLetras } from "./letras.ts";

export type DatosComprobante = {
  comprobante: string;
  pagadoEn: Date | string;
  agencia: string;
  cliente: string;
  tipoDoc: string;
  documento: string;
  prestamo: string;
  cuota: number;
  plazoMeses: number;
  vencimiento: string;
  moraAplicada: number;
  cuotaAplicada: number;
  monto: number;
  /** IGV (18 %) cobrado aparte con Flow; 0 si no hubo. No se aplica a la cuota. */
  igv?: number;
  medio: string;
  referencia: string | null;
  efectivoRecibido: number | null;
  /** Yape: lo que llegó realmente (puede ser más que lo cobrado). */
  yapeRecibido?: number | null;
  /** Lo que llegó de más y se devuelve al cliente (0 si nada). */
  exceso?: number;
  excesoDevueltoEn?: Date | string | null;
  /** "Yape (op. 123456)"; vacío si no se registró el medio. */
  excesoDevueltoComo?: string;
  saldoDespues: number;
  cuotaCancelada: boolean;
  mora: MoraTrasPago;
  cajero: string;
};

export type FilaComprobante =
  | { tipo: "dato" | "total"; etiqueta: string; valor: string }
  | { tipo: "nota"; texto: string };

export const NOTA_LEGAL =
  "Recibo interno de pago emitido por ALGARROBO. No es un comprobante electrónico de SUNAT ni tiene valor tributario.";

/** Datos del emisor que encabezan el recibo. */
export const EMISOR = { nombre: "ALGARROBO", giro: "Préstamos y créditos" };

export type ItemRecibo = { cantidad: number; descripcion: string; importe: string };

/** Fecha del pago en Lima como YYYY-MM-DD. */
function fechaIsoLima(d: Date | string): string {
  return new Date(d).toLocaleDateString("en-CA", { timeZone: "America/Lima" });
}

/**
 * Recibo con formato de boleta: emisor, número, cliente, ítems (cuota y mora), op. gravada, IGV,
 * importe total, monto en letras y texto del QR. Lo usan la página y el PDF, así se ven iguales.
 */
export function reciboBoleta(d: DatosComprobante) {
  const montoC = Math.round(d.monto * 100);
  const igvC = Math.round((d.igv ?? 0) * 100);
  const totalC = montoC + igvC;
  const items: ItemRecibo[] = [];
  if (d.cuotaAplicada > 0 || d.moraAplicada <= 0) {
    items.push({
      cantidad: 1,
      descripcion: `Pago de la cuota ${d.cuota} de ${d.plazoMeses} del préstamo ${d.prestamo} (vence ${fechaCorta(d.vencimiento)})`,
      importe: soles(d.cuotaAplicada),
    });
  }
  if (d.moraAplicada > 0) {
    items.push({
      cantidad: 1,
      descripcion: `Mora por atraso de la cuota ${d.cuota} (1 % diario)`,
      importe: soles(d.moraAplicada),
    });
  }
  return {
    titulo: "RECIBO DE PAGO",
    numero: d.comprobante,
    sucursal: `Sucursal ${d.agencia}`,
    datos: [
      { etiqueta: "Fecha de emisión", valor: fechaLima(d.pagadoEn) },
      { etiqueta: "Cliente", valor: d.cliente },
      { etiqueta: d.tipoDoc, valor: d.documento },
      { etiqueta: "Préstamo", valor: d.prestamo },
      { etiqueta: "Moneda", valor: "Soles (PEN)" },
    ],
    items,
    totales: [
      { etiqueta: igvC > 0 ? "Op. gravada" : "Op. inafecta", valor: soles(montoC / 100) },
      { etiqueta: IGV_ETIQUETA, valor: soles(igvC / 100) },
    ],
    total: soles(totalC / 100),
    enLetras: montoEnLetras(totalC),
    qr: [
      EMISOR.nombre,
      d.comprobante,
      fechaIsoLima(d.pagadoEn),
      `${d.tipoDoc} ${d.documento}`,
      (igvC / 100).toFixed(2),
      (totalC / 100).toFixed(2),
    ].join("|"),
  };
}

export function encabezado(d: DatosComprobante) {
  return {
    sucursal: `Comprobante de pago de cuota · Sucursal ${d.agencia}`,
    fecha: fechaLima(d.pagadoEn),
    detalle: [
      { etiqueta: "Cliente", valor: d.cliente },
      { etiqueta: d.tipoDoc, valor: d.documento },
      { etiqueta: "Préstamo", valor: d.prestamo },
      { etiqueta: "Cuota", valor: `${d.cuota} de ${d.plazoMeses} · vence ${fechaCorta(d.vencimiento)}` },
    ],
  };
}

/** Importes del pago: mora, abono, IGV y total. */
export function filasImportes(d: DatosComprobante): FilaComprobante[] {
  return [
    { tipo: "dato", etiqueta: "Mora cobrada", valor: soles(d.moraAplicada) },
    { tipo: "dato", etiqueta: "Abono a la cuota", valor: soles(d.cuotaAplicada) },
    ...((d.igv ?? 0) > 0
      ? [{ tipo: "dato" as const, etiqueta: IGV_ETIQUETA, valor: soles(d.igv ?? 0) }]
      : []),
    { tipo: "total", etiqueta: "TOTAL PAGADO", valor: soles((Math.round(d.monto * 100) + Math.round((d.igv ?? 0) * 100)) / 100) },
  ];
}

/** Todo el comprobante en filas: importes y luego el detalle del pago. */
export function filasComprobante(d: DatosComprobante): FilaComprobante[] {
  return [...filasImportes(d), ...filasPago(d)];
}

/** Cómo se pagó y cómo queda la cuota: medio, efectivo y vuelto, exceso de Yape, saldo y mora. */
export function filasPago(d: DatosComprobante): FilaComprobante[] {
  const filas: FilaComprobante[] = [
    {
      tipo: "dato",
      etiqueta: "Medio de pago",
      valor: `${ETIQUETA_MEDIO[d.medio] ?? d.medio}${d.referencia ? ` · op. ${d.referencia}` : ""}`,
    },
  ];
  if (d.medio === "efectivo" && d.efectivoRecibido !== null) {
    // El cliente pagó monto + IGV: el vuelto sale de ese total.
    const vuelto =
      (Math.round(d.efectivoRecibido * 100) - Math.round(d.monto * 100) - Math.round((d.igv ?? 0) * 100)) / 100;
    filas.push(
      { tipo: "dato", etiqueta: "Efectivo recibido", valor: soles(d.efectivoRecibido) },
      { tipo: "dato", etiqueta: "Vuelto entregado", valor: soles(vuelto) },
    );
  }
  if ((d.exceso ?? 0) > 0 && d.yapeRecibido != null) {
    filas.push(
      { tipo: "dato", etiqueta: "Yape recibido", valor: soles(d.yapeRecibido) },
      {
        tipo: "dato",
        etiqueta: "Exceso a devolver al cliente",
        valor: `${soles(d.exceso ?? 0)} · ${d.excesoDevueltoEn ? `devuelto el ${fechaLima(d.excesoDevueltoEn)}${d.excesoDevueltoComo ? ` por ${d.excesoDevueltoComo}` : ""}` : "pendiente"}`,
      },
    );
  }
  filas.push(
    d.cuotaCancelada
      ? { tipo: "dato", etiqueta: "Estado de la cuota", valor: "CANCELADA" }
      : { tipo: "dato", etiqueta: "Saldo pendiente de la cuota", valor: soles(d.saldoDespues) },
  );
  if (d.mora) {
    filas.push({
      tipo: "nota",
      texto:
        d.mora.tipo === "detenida"
          ? `Amortización: mora detenida hasta el ${fechaCorta(d.mora.hasta)}; se reanuda el ${fechaCorta(d.mora.reanuda)} al 1 % diario sobre ${soles(d.mora.saldo)}.`
          : "La mora sigue corriendo al 1 % diario sobre el saldo de la cuota.",
    });
  }
  return filas;
}
