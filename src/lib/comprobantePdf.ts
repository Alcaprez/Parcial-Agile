// PDF del recibo de pago (formato boleta) que se adjunta al correo: mismo contenido y orden que la
// página web del recibo, armado con el mismo modelo (reciboBoleta / filasPago).
// JS puro (pdf-lib): funciona en Vercel y en `npm test`.
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { DatosComprobante } from "./comprobantePago";
import {
  EMISOR,
  filasPago,
  NOTA_LEGAL,
  reciboBoleta,
  type DatosComprobante as DatosVista,
} from "./comprobanteVista.ts";
import { qrMatriz } from "./qr.ts";

// La fuente estándar del PDF solo codifica Latin-1: cualquier otro carácter se reemplaza.
const limpiar = (s: string) => s.replace(/[^\x20-\x7E -ÿ]/g, "?");

/** Los datos del correo con los nombres del modelo de la página. */
function aVista(d: DatosComprobante): DatosVista {
  return {
    comprobante: d.comprobante,
    pagadoEn: d.pagadoEn,
    agencia: d.agencia,
    cliente: d.cliente,
    tipoDoc: d.tipoDoc,
    documento: d.documento,
    prestamo: d.solicitud,
    cuota: d.numeroCuota,
    plazoMeses: d.plazoMeses,
    vencimiento: d.vencimiento,
    moraAplicada: d.moraCobrada,
    cuotaAplicada: d.abonoCuota,
    monto: d.monto,
    igv: d.igv ?? 0,
    medio: d.medio,
    referencia: d.referencia,
    efectivoRecibido: d.efectivoRecibido,
    yapeRecibido: d.yapeRecibido ?? null,
    exceso: d.exceso ?? 0,
    excesoDevueltoEn: d.excesoDevueltoEn ?? null,
    excesoDevueltoComo: d.excesoDevueltoComo ?? "",
    saldoDespues: d.saldoDespues,
    cuotaCancelada: d.cuotaCancelada,
    mora: d.mora,
    cajero: d.cajero,
  };
}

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
  const v = aVista(d);
  const r = reciboBoleta(v);
  const blanco = rgb(1, 1, 1);
  const centrado = (s: string, cx: number, y: number, tam: number, fuente = normal, color = negro) => {
    const t = limpiar(s);
    pagina.drawText(t, { x: cx - fuente.widthOfTextAtSize(t, tam) / 2, y, size: tam, font: fuente, color });
  };
  const linea = (yy: number, grosor = 0.7, color = lineaSuave, punteada = false, desde = margen) =>
    pagina.drawLine({
      start: { x: desde, y: yy },
      end: { x: derechaX, y: yy },
      thickness: grosor,
      color,
      ...(punteada ? { dashArray: [3, 3] } : {}),
    });

  // Encabezado: emisor a la izquierda, recuadro con el tipo y número a la derecha
  let y = height - 64;
  texto(EMISOR.nombre, margen, y, 22, negrita, marino);
  texto(EMISOR.giro, margen, y - 16, 10, normal, gris);
  texto(r.sucursal, margen, y - 29, 10, normal, gris);
  const cajaAncho = 190;
  const cajaAlto = 58;
  const cajaX = derechaX - cajaAncho;
  pagina.drawRectangle({ x: cajaX, y: y - 38, width: cajaAncho, height: cajaAlto, borderColor: marino, borderWidth: 2 });
  centrado(r.titulo, cajaX + cajaAncho / 2, y + 2, 11, negrita, marino);
  centrado(r.numero, cajaX + cajaAncho / 2, y - 22, ajustado(r.numero, cajaAncho - 16, 18, negrita), negrita, marino);
  y -= 52;
  linea(y, 2, marino);
  y -= 26;

  // Datos del recibo (dos columnas)
  const columna2 = margen + anchoUtil / 2 + 10;
  const anchoCol = anchoUtil / 2 - 20;
  r.datos.forEach((x, i) => {
    const cx = i % 2 === 0 ? margen : columna2;
    texto(x.etiqueta.toUpperCase(), cx, y, 8, negrita, gris);
    texto(x.valor, cx, y - 14, ajustado(x.valor, anchoCol, 11), normal);
    if (i % 2 === 1 || i === r.datos.length - 1) y -= 36;
  });
  y -= 4;

  // Ítems
  const colCant = margen + 26;
  const colDesc = margen + 60;
  const anchoDesc = derechaX - 90 - colDesc;
  pagina.drawRectangle({ x: margen, y: y - 6, width: anchoUtil, height: 20, color: marino });
  centrado("CANT.", colCant, y, 8, negrita, blanco);
  texto("DESCRIPCIÓN", colDesc, y, 8, negrita, blanco);
  const imp = "IMPORTE";
  texto(imp, derechaX - 8 - negrita.widthOfTextAtSize(imp, 8), y, 8, negrita, blanco);
  y -= 26;
  for (const it of r.items) {
    const lineas = envolver(limpiar(it.descripcion), normal, 10, anchoDesc);
    centrado(String(it.cantidad), colCant, y, 10);
    lineas.forEach((l, i) => texto(l, colDesc, y - i * 13, 10));
    const t = limpiar(it.importe);
    pagina.drawText(t, { x: derechaX - 8 - normal.widthOfTextAtSize(t, 10), y, size: 10, font: normal, color: negro });
    y -= 13 * lineas.length + 6;
    linea(y + 4, 0.7, lineaSuave, true);
    y -= 12;
  }

  // Totales a la derecha y monto en letras a la izquierda
  const anchoTot = 230;
  const totX = derechaX - anchoTot;
  const yLetras = y;
  for (const t of r.totales) {
    texto(t.etiqueta, totX, y, 10);
    aDerecha(t.valor, y, 10);
    linea(y - 7, 0.7, lineaSuave, true, totX);
    y -= 22;
  }
  texto("IMPORTE TOTAL", totX, y, 13, negrita);
  aDerecha(r.total, y, 13, negrita);
  linea(y - 8, 2, marino, false, totX);
  envolver(limpiar(r.enLetras), negrita, 9, totX - margen - 20).forEach((l, i) =>
    texto(l, margen, yLetras - i * 12, 9, negrita),
  );
  y -= 34;

  // Detalle del pago: medio, efectivo y vuelto, exceso de Yape, saldo de la cuota y mora
  for (const fila of filasPago(v)) {
    if (fila.tipo === "nota") {
      y -= 4;
      for (const l of envolver(limpiar(fila.texto), normal, 10, anchoUtil)) {
        texto(l, margen, y, 10);
        y -= 14;
      }
      continue;
    }
    texto(fila.etiqueta, margen, y, 10);
    aDerecha(fila.valor, y, ajustado(fila.valor, anchoUtil / 2, 10));
    linea(y - 8, 0.7, lineaSuave, true);
    y -= 24;
  }

  // Pie: QR con los datos del recibo y nota
  y -= 12;
  const matriz = qrMatriz(r.qr);
  const ladoQr = 84;
  const modulo = ladoQr / matriz.length;
  const qrY = y - ladoQr;
  matriz.forEach((fila, i) =>
    fila.forEach((oscuro, j) => {
      if (oscuro) {
        pagina.drawRectangle({
          x: margen + j * modulo,
          y: qrY + ladoQr - (i + 1) * modulo,
          width: modulo,
          height: modulo,
          color: negro,
        });
      }
    }),
  );
  const pieX = margen + ladoQr + 16;
  let pieY = y - 20;
  texto(`Atendido por ${d.cajero}.`, pieX, pieY, 9, normal, gris);
  for (const l of envolver(limpiar(NOTA_LEGAL), normal, 9, derechaX - pieX)) {
    pieY -= 13;
    texto(l, pieX, pieY, 9, normal, gris);
  }

  return pdf.save();
}
