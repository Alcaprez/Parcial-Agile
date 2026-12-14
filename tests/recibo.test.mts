// Recibo de pago con formato de boleta: monto en letras, ítems, totales y QR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enteroEnLetras, montoEnLetras } from "../src/lib/letras.ts";
import { filasComprobante, filasImportes, filasPago, NOTA_LEGAL, reciboBoleta, type DatosComprobante } from "../src/lib/comprobanteVista.ts";
import { qrMatriz, qrSvg } from "../src/lib/qr.ts";
import { armarPdfPago } from "../src/lib/comprobantePdf.ts";

test("números en letras: casos especiales del castellano", () => {
  const casos: [number, string][] = [
    [0, "CERO"], [1, "UNO"], [15, "QUINCE"], [16, "DIECISÉIS"], [21, "VEINTIUNO"], [22, "VEINTIDÓS"],
    [30, "TREINTA"], [31, "TREINTA Y UNO"], [99, "NOVENTA Y NUEVE"], [100, "CIEN"], [101, "CIENTO UNO"],
    [118, "CIENTO DIECIOCHO"], [500, "QUINIENTOS"], [999, "NOVECIENTOS NOVENTA Y NUEVE"], [1000, "MIL"],
    [1001, "MIL UNO"], [2100, "DOS MIL CIEN"], [21000, "VEINTIÚN MIL"], [31000, "TREINTA Y UN MIL"],
    [101000, "CIENTO UN MIL"], [100000, "CIEN MIL"], [1_000_000, "UN MILLÓN"], [2_500_000, "DOS MILLONES QUINIENTOS MIL"],
    [21_000_001, "VEINTIÚN MILLONES UNO"],
  ];
  for (const [n, esperado] of casos) assert.equal(enteroEnLetras(n), esperado, String(n));
  assert.throws(() => enteroEnLetras(-1));
  assert.throws(() => enteroEnLetras(1.5));
});

test("monto en letras: soles con céntimos en /100", () => {
  assert.equal(montoEnLetras(11800), "SON: CIENTO DIECIOCHO CON 00/100 SOLES");
  assert.equal(montoEnLetras(42873), "SON: CUATROCIENTOS VEINTIOCHO CON 73/100 SOLES");
  assert.equal(montoEnLetras(5), "SON: CERO CON 05/100 SOLES");
  assert.throws(() => montoEnLetras(-1));
});

const base: DatosComprobante = {
  comprobante: "REC-000123", pagadoEn: "2026-12-14T15:00:00Z", agencia: "Trujillo", cliente: "ANA PÉREZ",
  tipoDoc: "DNI", documento: "45871236", prestamo: "SOL-0007", cuota: 2, plazoMeses: 6, vencimiento: "2026-12-10",
  moraAplicada: 3.63, cuotaAplicada: 359.7, monto: 363.33, igv: 65.4, medio: "efectivo", referencia: null,
  efectivoRecibido: 450, saldoDespues: 0, cuotaCancelada: true, mora: null, cajero: "Agente Trujillo",
};

test("recibo tipo boleta: ítems de cuota y mora, op. gravada + IGV = importe total, en letras", () => {
  const r = reciboBoleta(base);
  assert.equal(r.titulo, "RECIBO DE PAGO");
  assert.equal(r.numero, "REC-000123");
  assert.equal(r.items.length, 2);
  assert.match(r.items[0].descripcion, /cuota 2 de 6 del préstamo SOL-0007 \(vence 10\/12\/2026\)/);
  assert.match(r.items[1].descripcion, /Mora/);
  assert.deepEqual(r.totales.map((t) => t.etiqueta), ["Op. gravada", "IGV (18 %)"]);
  assert.equal(r.total.replace(/\s/g, ""), "S/428.73");
  assert.equal(r.enLetras, "SON: CUATROCIENTOS VEINTIOCHO CON 73/100 SOLES");
  assert.equal(r.qr, "ALGARROBO|REC-000123|2026-12-14|DNI 45871236|65.40|428.73");
  assert.ok(r.datos.some((x) => x.etiqueta === "DNI" && x.valor === "45871236"));
});

test("recibo tipo boleta: sin mora solo hay un ítem; pago antiguo sin IGV es op. inafecta", () => {
  const r = reciboBoleta({ ...base, moraAplicada: 0, cuotaAplicada: 100, monto: 100, igv: 0 });
  assert.equal(r.items.length, 1);
  assert.equal(r.totales[0].etiqueta, "Op. inafecta");
  assert.equal(r.enLetras, "SON: CIEN CON 00/100 SOLES");
  // Solo mora (sin abono a la cuota): un ítem de mora
  const soloMora = reciboBoleta({ ...base, moraAplicada: 5, cuotaAplicada: 0, monto: 5, igv: 0.9 });
  assert.equal(soloMora.items.length, 1);
  assert.match(soloMora.items[0].descripcion, /Mora/);
});

test("recibo: el detalle del pago no repite los importes y juntos forman el comprobante completo", () => {
  const pago = filasPago(base);
  assert.ok(!pago.some((f) => f.tipo !== "nota" && /TOTAL|IGV|Mora cobrada|Abono/.test(f.etiqueta)));
  assert.ok(pago.some((f) => f.tipo === "dato" && f.etiqueta === "Vuelto entregado"));
  assert.deepEqual(filasComprobante(base), [...filasImportes(base), ...pago]);
});

test("recibo: la nota dice claramente que es interno y sin valor tributario", () => {
  assert.match(NOTA_LEGAL, /Recibo interno/);
  assert.match(NOTA_LEGAL, /No es un comprobante electrónico de SUNAT/);
});

test("QR: matriz cuadrada y SVG solo con geometría", () => {
  const m = qrMatriz("ALGARROBO|REC-000123");
  assert.ok(m.length >= 21);
  assert.ok(m.every((f) => f.length === m.length));
  const svg = qrSvg("<script>alert(1)</script>");
  assert.doesNotMatch(svg, /script/);
  assert.match(svg, /^<svg [^>]*viewBox="0 0 \d+ \d+"/);
});

test("PDF del recibo: se genera con ítems, mora y exceso de Yape", async () => {
  const pdf = await armarPdfPago({
    pagoId: 9, solicitudId: 7, comprobante: "REC-000009", monto: 363.33, igv: 65.4, moraCobrada: 3.63, abonoCuota: 359.7,
    medio: "yape", referencia: "123456", efectivoRecibido: null, yapeRecibido: 430, exceso: 1.27, excesoDevueltoEn: null,
    pagadoEn: new Date("2026-12-14T15:00:00Z"), numeroCuota: 2, plazoMeses: 3, vencimiento: "2026-12-10",
    solicitud: "SOL-0007", agencia: "Trujillo", cliente: "QUISPE MAMANI CARLOS ALBERTO", tipoDoc: "DNI",
    documento: "45871236", cajero: "Agente Trujillo", correo: "x@correo.com", saldoDespues: 120.5,
    cuotaCancelada: false, mora: { tipo: "detenida", hasta: "2026-12-31", reanuda: "2027-01-01", saldo: 120.5 },
  });
  assert.equal(new TextDecoder().decode(pdf.slice(0, 5)), "%PDF-");
});
