// PDF del comprobante de pago que se adjunta al correo: mismo contenido y orden que la página web
// del comprobante. JS puro (pdf-lib): funciona en Vercel y en `npm test`.
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { DatosComprobante } from "./comprobantePago";
import { IGV_ETIQUETA } from "./igv.ts";

const NOMBRE_MEDIO = { efectivo: "Efectivo", yape: "Yape", transferencia: "Transferencia" } as const;

// La fuente estándar del PDF solo codifica Latin-1: cualquier otro carácter se reemplaza.
const limpiar = (s: string) => s.replace(/[^\x20-\x7E -ÿ]/g, "?");
const soles = (n: number) => new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(n);
const fechaCorta = (v: string) => v.split("-").reverse().join("/");
const fechaLima = (d: Date) =>
  d.toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" });

function envolver(texto: string, fuente: PDFFont, tam: number, ancho: number): string[] {
  const lineas: string[] = [];
  let actual = "";
  for (const palabra of texto.split(/\s+/)) {
    const prueba = actual ? `${actual} ${palabra}` : palabra;
    if (actual && fuente.widthOfTextAtSize(prueba, tam) > ancho) {
      lineas.push(actual);
      actual = palabra;
    } else {
      actual = prueba;
    }
  }
  if (actual) lineas.push(actual);
  return lineas;
}

export async function armarPdfPago(d: DatosComprobante): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const pagina = pdf.addPage([595, 842]); // A4
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrita = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { width, height } = pagina.getSize();
  const margen = 56;
  const derechaX = width - margen;
  const anchoUtil = width - 2 * margen;
  const gris = rgb(0.39, 0.44, 0.54); // --muted
  const marino = rgb(0.04, 0.145, 0.25); // --brand-900
  const negro = rgb(0.1, 0.1, 0.1);
  const lineaSuave = rgb(0.81, 0.84, 0.89); // --line-strong

  const texto = (s: string, x: number, y: number, tam: number, fuente = normal, color = negro) =>
    pagina.drawText(limpiar(s), { x, y, size: tam, font: fuente, color });
  const aDerecha = (s: string, y: number, tam: number, fuente = normal, color = negro) => {
    const t = limpiar(s);
    pagina.drawText(t, { x: derechaX - fuente.widthOfTextAtSize(t, tam), y, size: tam, font: fuente, color });
  };
  // Reduce el tamaño de la letra si el valor no cabe en `ancho`.
  const ajustado = (s: string, ancho: number, tam: number, fuente = normal) => {
    let t = tam;
    while (t > 7 && fuente.widthOfTextAtSize(limpiar(s), t) > ancho) t -= 0.5;
    return t;
  };

  // Encabezado
  let y = height - 70;
  texto("ALGARROBO", margen, y, 22, negrita);
  texto(`Comprobante de pago de cuota · Sucursal ${d.agencia}`, margen, y - 18, 10, normal, gris);
  aDerecha(d.comprobante, y, 22, negrita, marino);
  aDerecha(fechaLima(d.pagadoEn), y - 18, 10);
  y -= 34;
  pagina.drawLine({ start: { x: margen, y }, end: { x: derechaX, y }, thickness: 2, color: marino });
  y -= 34;

  // Datos del cliente y la cuota (dos columnas)
  const columna2 = margen + anchoUtil / 2 + 10;
  const anchoCol = anchoUtil / 2 - 20;
  const dato = (etiqueta: string, valor: string, x: number, yy: number) => {
    texto(etiqueta.toUpperCase(), x, yy, 8, negrita, gris);
    texto(valor, x, yy - 16, ajustado(valor, anchoCol, 12), normal);
  };
  dato("Cliente", d.cliente, margen, y);
  dato(d.tipoDoc, d.documento, columna2, y);
  y -= 46;
  dato("Préstamo", d.solicitud, margen, y);
  dato("Cuota", `${d.numeroCuota} de ${d.plazoMeses} · vence ${fechaCorta(d.vencimiento)}`, columna2, y);
  y -= 44;

  // Tabla de importes
  const fila = (etiqueta: string, valor: string, total = false) => {
    const tam = total ? 15 : 11;
    const fuente = total ? negrita : normal;
    texto(etiqueta, margen, y, tam, fuente);
    aDerecha(valor, y, tam, fuente);
    const base = y - (total ? 9 : 8);
    pagina.drawLine({
      start: { x: margen, y: base },
      end: { x: derechaX, y: base },
      thickness: total ? 2 : 0.7,
      color: total ? marino : lineaSuave,
      ...(total ? {} : { dashArray: [3, 3] }),
    });
    y -= total ? 32 : 26;
  };
  fila("Mora cobrada", soles(d.moraCobrada));
  fila("Abono a la cuota", soles(d.abonoCuota));
  const igv = d.igv ?? 0;
  if (igv > 0) fila(IGV_ETIQUETA, soles(igv));
  fila("TOTAL PAGADO", soles((Math.round(d.monto * 100) + Math.round(igv * 100)) / 100), true);
  fila("Medio de pago", `${NOMBRE_MEDIO[d.medio]}${d.referencia ? ` · op. ${d.referencia}` : ""}`);
  if (d.medio === "efectivo" && d.efectivoRecibido !== null) {
    fila("Efectivo recibido", soles(d.efectivoRecibido));
    fila(
      "Vuelto entregado",
      soles((Math.round(d.efectivoRecibido * 100) - Math.round(d.monto * 100) - Math.round(igv * 100)) / 100),
    );
  }
  if ((d.exceso ?? 0) > 0 && d.yapeRecibido != null) {
    fila("Yape recibido", soles(d.yapeRecibido));
    fila("Exceso a devolver al cliente", `${soles(d.exceso ?? 0)}${d.excesoDevueltoEn ? ` (devuelto${d.excesoDevueltoComo ? ` por ${d.excesoDevueltoComo}` : ""})` : " (pendiente)"}`);
  }
  fila(
    d.cuotaCancelada ? "Estado de la cuota" : "Saldo pendiente de la cuota",
    d.cuotaCancelada ? "CANCELADA" : soles(d.saldoDespues),
  );

  if (d.mora) {
    const nota =
      d.mora.tipo === "detenida"
        ? `Amortización: mora detenida hasta el ${fechaCorta(d.mora.hasta)}; se reanuda el ${fechaCorta(d.mora.reanuda)} al 1 % diario sobre ${soles(d.mora.saldo)}.`
        : "La mora sigue corriendo al 1 % diario sobre el saldo de la cuota.";
    for (const l of envolver(limpiar(nota), normal, 10, anchoUtil)) {
      texto(l, margen, y, 10);
      y -= 14;
    }
    y -= 6;
  }

  // Pie
  y -= 10;
  texto(`Atendido por ${d.cajero}.`, margen, y, 9, normal, gris);
  texto("Constancia interna de pago; no reemplaza un comprobante electrónico de SUNAT.", margen, y - 13, 9, normal, gris);

  return pdf.save();
}
