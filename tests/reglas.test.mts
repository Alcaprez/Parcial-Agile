// Pruebas de las reglas de cobranza (mora y colores). Ejecutar con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularDeuda, colorCuota, colorPrestamo, finDeMes, inicioMesSiguiente, moraTrasPago, simularPago } from "../src/lib/mora.ts";
import { evaluarCierre, etiquetaDiferencia, puedeRevisar } from "../src/lib/caja.ts";
import { errorEfectivoRecibido, errorMontoRecibido } from "../src/lib/pagoValidacion.ts";
import { armarCorreoPago } from "../src/lib/correoPago.ts";
import { armarPdfPago } from "../src/lib/comprobantePdf.ts";

const pago = (fecha: string, monto: number) => ({ fecha, monto });

test("mora: 1 % diario sobre el saldo desde el día siguiente al vencimiento", () => {
  const d = calcularDeuda("2026-12-01", 100, [], "2026-12-10");
  assert.equal(d.mora, 9);
  assert.equal(d.deuda, 109);
  assert.equal(d.diasAtraso, 9);
});

test("mora: el día del vencimiento todavía no hay mora", () => {
  assert.equal(calcularDeuda("2026-12-12", 100, [], "2026-12-12").mora, 0);
});

test("mora: amortizar detiene la mora hasta fin de mes", () => {
  // Al 05-dic debe 4.00 de mora; paga 50 → 4 a la mora y 46 al saldo (queda 54).
  const pagos = [pago("2026-12-05", 50)];
  const d10 = calcularDeuda("2026-12-01", 100, pagos, "2026-12-10");
  assert.equal(d10.saldo, 54);
  assert.equal(d10.mora, 0);
  assert.equal(d10.moraDetenida, true);
  assert.equal(calcularDeuda("2026-12-01", 100, pagos, "2026-12-31").deuda, 54);
});

test("mora: el 1.º del mes siguiente se vuelve a aplicar sobre el saldo", () => {
  const d = calcularDeuda("2026-12-01", 100, [pago("2026-12-05", 50)], "2027-01-05");
  assert.equal(d.mora, 2.7); // 5 días × 1 % de 54
  assert.equal(d.moraDetenida, false);
});

test("mora: pagar solo la mora (o un monto simbólico) no la detiene", () => {
  const soloMora = calcularDeuda("2026-12-01", 100, [pago("2026-12-05", 4)], "2026-12-10");
  assert.equal(soloMora.saldo, 100);
  assert.equal(soloMora.mora, 5);
  assert.equal(soloMora.moraDetenida, false);
  const centimo = calcularDeuda("2026-12-01", 100, [pago("2026-12-05", 0.01)], "2026-12-10");
  assert.equal(centimo.moraDetenida, false);
});

test("mora: un abono antes del vencimiento no detiene la mora", () => {
  const d = calcularDeuda("2026-12-10", 100, [pago("2026-12-05", 20)], "2026-12-15");
  assert.equal(d.saldo, 80);
  assert.equal(d.mora, 4); // 5 días × 0.80
});

test("datos reales SOL-0007: abono de S/ 30 el 08-dic no detiene la mora (deuda S/ 373.11 al 12-dic)", () => {
  const d = calcularDeuda("2026-12-01", 363.33, [pago("2026-12-08", 30)], "2026-12-12");
  assert.equal(d.deuda, 373.11); // 358.76 de saldo + 14.35 de mora que siguió corriendo
  // S/ 4.57 de cuota no llega al 25 % del saldo: la mora ya no se detiene.
  assert.equal(d.moraDetenida, false);
});

test("datos reales SOL-0001: 20 días de atraso → mora S/ 29.08 y cuota cancelada", () => {
  const d = calcularDeuda("2026-11-19", 145.42, [pago("2026-12-09", 174.5)], "2026-12-09");
  assert.equal(d.pagada, true);
  assert.equal(d.diasMora, 20);
});

test("colores: rojo moroso, amarillo hoy, verde esta semana, negro pagada", () => {
  const sabado = "2026-12-12";
  assert.equal(colorCuota("2026-12-11", false, sabado), "rojo");
  assert.equal(colorCuota("2026-12-12", false, sabado), "amarillo");
  assert.equal(colorCuota("2026-12-13", false, sabado), "verde");
  assert.equal(colorCuota("2026-12-14", false, sabado), "ninguno");
  assert.equal(colorCuota("2026-12-11", true, sabado), "negro");
  const lunes = "2026-12-14";
  assert.equal(colorCuota("2026-12-20", false, lunes), "verde");
  assert.equal(colorCuota("2026-12-21", false, lunes), "ninguno");
});

test("colores: la semana va de lunes a domingo (cada día de la semana)", () => {
  // Semana del lunes 2026-12-07 al domingo 2026-12-13.
  const dias = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
  dias.forEach((hoy, i) => {
    // Un día de la semana ya pasado es moroso; hoy es amarillo; mañana..domingo es verde.
    dias.forEach((venc, j) => {
      const esperado = j < i ? "rojo" : j === i ? "amarillo" : "verde";
      assert.equal(colorCuota(venc, false, hoy), esperado, `hoy=${hoy} vence=${venc}`);
    });
    assert.equal(colorCuota("2026-12-14", false, hoy), i === 6 ? "ninguno" : "ninguno");
    assert.equal(colorCuota("2026-12-06", false, hoy), "rojo", "el domingo anterior ya es moroso");
  });
});

test("colores: en domingo no hay verde (solo hoy amarillo y mañana ya es otra semana)", () => {
  assert.equal(colorCuota("2026-12-13", false, "2026-12-13"), "amarillo");
  assert.equal(colorCuota("2026-12-14", false, "2026-12-13"), "ninguno");
});

test("colores: la semana cruza el cambio de mes y de año", () => {
  // Jueves 2026-12-31: la semana termina el domingo 2027-01-03.
  assert.equal(colorCuota("2027-01-01", false, "2026-12-31"), "verde");
  assert.equal(colorCuota("2027-01-03", false, "2026-12-31"), "verde");
  assert.equal(colorCuota("2027-01-04", false, "2026-12-31"), "ninguno");
  assert.equal(colorCuota("2026-12-30", false, "2026-12-31"), "rojo");
});

test("colores: pagada es negro sin importar la fecha (vencida, de hoy, de la semana o futura)", () => {
  for (const venc of ["2026-11-01", "2026-12-12", "2026-12-13", "2027-02-01"]) {
    assert.equal(colorCuota(venc, true, "2026-12-12"), "negro", venc);
  }
});

test("colores: una cuota vencida pagada por completo con mora queda en negro (calcularDeuda.pagada)", () => {
  // Cuota 100 vencida el 2026-12-01; el 2026-12-05 se paga mora (4) + cuota (100).
  const d = calcularDeuda("2026-12-01", 100, [{ fecha: "2026-12-05", monto: 104 }], "2026-12-12");
  assert.equal(d.pagada, true);
  assert.equal(colorCuota("2026-12-01", d.pagada, "2026-12-12"), "negro");
});

test("colores: pago parcial de una cuota vencida sigue en rojo", () => {
  const d = calcularDeuda("2026-12-01", 100, [{ fecha: "2026-12-05", monto: 50 }], "2026-12-12");
  assert.equal(d.pagada, false);
  assert.equal(colorCuota("2026-12-01", d.pagada, "2026-12-12"), "rojo");
});

test("fin de mes y mes siguiente", () => {
  assert.equal(finDeMes("2026-12-12"), "2026-12-31");
  assert.equal(finDeMes("2028-02-10"), "2028-02-29");
  assert.equal(inicioMesSiguiente("2026-12-12"), "2027-01-01");
});

test("color del préstamo: usa la cuota pendiente más antigua", () => {
  const hoy = "2026-12-12"; // sábado
  assert.equal(colorPrestamo("2026-12-01", false, hoy), "rojo");
  assert.equal(colorPrestamo("2026-12-12", false, hoy), "amarillo");
  assert.equal(colorPrestamo("2026-12-13", false, hoy), "verde");
  assert.equal(colorPrestamo("2026-12-20", false, hoy), "ninguno");
  assert.equal(colorPrestamo(null, true, hoy), "negro");
});

test("color del préstamo: pagó la cuota del mes y la próxima es del mes siguiente => negro", () => {
  assert.equal(colorPrestamo("2027-01-20", true, "2026-12-12"), "negro");
  // Si la próxima ya está vencida sigue rojo aunque haya pagado otra
  assert.equal(colorPrestamo("2026-12-05", true, "2026-12-12"), "rojo");
  // Sin pago este mes y cuota lejana: sin color
  assert.equal(colorPrestamo("2027-01-20", false, "2026-12-12"), "ninguno");
});

test("simularPago coincide con calcularDeuda: amortiza y detiene la mora", () => {
  const hoy = "2026-12-10";
  const antes = calcularDeuda("2026-12-01", 100, [], hoy); // mora 9
  const sim = simularPago({ saldo: antes.saldo, mora: antes.mora, diasAtraso: antes.diasAtraso }, 34, hoy);
  assert.equal(sim.amortiza, true);
  assert.equal(sim.moraRestante, 0);
  assert.equal(sim.saldoRestante, 75);
  assert.equal(sim.detenidaHasta, "2026-12-31");
  assert.equal(sim.reanudaEl, "2027-01-01");
  const despues = calcularDeuda("2026-12-01", 100, [{ fecha: hoy, monto: 34 }], "2026-12-20");
  assert.equal(despues.moraDetenida, true);
  assert.equal(despues.mora, 0);
});

test("simularPago: pagar solo la mora o menos no detiene la mora", () => {
  const hoy = "2026-12-10";
  const s1 = simularPago({ saldo: 100, mora: 9, diasAtraso: 9 }, 9, hoy);
  assert.equal(s1.amortiza, false);
  const s2 = simularPago({ saldo: 100, mora: 9, diasAtraso: 9 }, 5, hoy);
  assert.equal(s2.amortiza, false);
  assert.equal(s2.faltaParaAmortizar, 29); // 4 de mora + 25 de cuota (25 % de 100)
  const s3 = simularPago({ saldo: 100, mora: 9, diasAtraso: 9 }, 109, hoy);
  assert.equal(s3.cancela, true);
  assert.equal(s3.amortiza, false);
});
test("mora: 1 % exacto sobre el total de días (cuota chica de S/ 3.69)", () => {
  assert.equal(calcularDeuda("2026-12-04", 3.69, [], "2026-12-14").mora, 0.37);
  assert.equal(calcularDeuda("2026-12-04", 3.69, [], "2027-01-03").mora, 1.11);
  const d = calcularDeuda("2026-12-04", 3.69, [pago("2026-12-14", 2)], "2026-12-15");
  assert.equal(d.saldo, 2.06);
  assert.equal(d.deuda, 2.06);
});

test("mora: pagar exactamente la deuda mostrada cancela la cuota", () => {
  for (const total of [0.1, 0.49, 3.69, 17.68, 145.42]) {
    for (const hoy of ["2026-12-02", "2026-12-06", "2026-12-18", "2027-02-10"]) {
      const { deuda } = calcularDeuda("2026-12-01", total, [], hoy);
      assert.equal(calcularDeuda("2026-12-01", total, [pago(hoy, deuda)], hoy).pagada, true, total + " " + hoy);
    }
  }
});

test("pagos digitales: el monto visto en la cuenta debe coincidir al céntimo", () => {
  assert.equal(errorMontoRecibido("4.06", "4.06"), null);
  assert.equal(errorMontoRecibido("4,06", "4.06"), null);
  for (const mal of ["", "abc", "4.05", "4.07", "40.6"]) assert.ok(errorMontoRecibido(mal, "4.06"), mal);
});

test("efectivo: lo recibido es opcional y debe cubrir el pago", () => {
  assert.equal(errorEfectivoRecibido("", "4.06"), null);
  assert.equal(errorEfectivoRecibido("4.06", "4.06"), null);
  assert.equal(errorEfectivoRecibido("10,00", "4.06"), null);
  for (const mal of ["abc", "4.05", "0"]) assert.ok(errorEfectivoRecibido(mal, "4.06"), mal);
});

test("comprobante: indica si la mora quedó detenida o sigue corriendo", () => {
  const tras = (monto: number, venc = "2026-12-03") =>
    moraTrasPago(calcularDeuda(venc, 3.69, [{ fecha: "2026-12-13", monto }], "2026-12-13"), "2026-12-13");
  assert.deepEqual(tras(0.37), { tipo: "corre", saldo: 3.69 });
  assert.deepEqual(tras(2.22), { tipo: "detenida", hasta: "2026-12-31", reanuda: "2027-01-01", saldo: 1.84 });
  assert.equal(tras(4.06), null);
  assert.equal(tras(1, "2026-12-20"), null);
});

test("caja: el cierre compara lo contado con lo registrado", () => {
  assert.deepEqual(evaluarCierre(1500, "15", ""), { ok: true, contadoC: 1500, diferenciaC: 0 });
  assert.deepEqual(evaluarCierre(0, "0", ""), { ok: true, contadoC: 0, diferenciaC: 0 });
  assert.equal(evaluarCierre(1500, "", "").ok, false);
  assert.equal(evaluarCierre(1500, "abc", "").ok, false);
  // Con faltante o sobrante la observación es obligatoria.
  assert.equal(evaluarCierre(1500, "14.50", "").ok, false);
  assert.deepEqual(evaluarCierre(1500, "14,50", "Vuelto mal dado"), { ok: true, contadoC: 1450, diferenciaC: -50 });
  assert.equal(etiquetaDiferencia(0), "Cuadra");
  assert.equal(etiquetaDiferencia(-0.5), "Faltante");
  assert.equal(etiquetaDiferencia(0.1), "Sobrante");
});

test("caja: nadie revisa su propio cierre; el admin revisa su sucursal y el dueño todas", () => {
  const cierre = { usuario_id: 5, agencia_id: 1 };
  assert.equal(puedeRevisar({ id: 2, rol: "administrador", agenciaId: 1 }, cierre), true);
  assert.equal(puedeRevisar({ id: 3, rol: "administrador", agenciaId: 2 }, cierre), false);
  assert.equal(puedeRevisar({ id: 9, rol: "agente", agenciaId: 1 }, cierre), false);
  assert.equal(puedeRevisar({ id: 1, rol: "dueno", agenciaId: null }, cierre), true);
  assert.equal(puedeRevisar({ id: 2, rol: "administrador", agenciaId: 1 }, { usuario_id: 2, agencia_id: 1 }), false);
});

test("mora: amortizar exige el 25 % del saldo (cuota de S/ 100, mora de S/ 4 al 05-dic)", () => {
  // 4 de mora + 24 de cuota (24 %): no alcanza.
  const poco = calcularDeuda("2026-12-01", 100, [pago("2026-12-05", 28)], "2026-12-10");
  assert.equal(poco.moraDetenida, false);
  assert.equal(poco.mora, 3.8); // 5 días × 1 % de 76
  // 4 de mora + 25 de cuota (25 % exacto): sí.
  const justo = calcularDeuda("2026-12-01", 100, [pago("2026-12-05", 29)], "2026-12-10");
  assert.equal(justo.moraDetenida, true);
  assert.equal(justo.mora, 0);
  assert.equal(justo.saldo, 75);
});

test("mora: tras amortizar, la mora se reanuda el mes siguiente sobre el saldo restante", () => {
  const d = calcularDeuda("2026-12-01", 100, [pago("2026-12-05", 29)], "2027-01-05");
  assert.equal(d.saldo, 75);
  assert.equal(d.mora, 3.75); // 5 días × 1 % de 75
});

test("correo de pago: incluye monto, desglose, operación y escapa el HTML", () => {
  const c = armarCorreoPago({
    comprobante: "REC-000007",
    cliente: "ANA <b>PEREZ</b>",
    solicitud: "SOL-0033",
    agencia: "Trujillo",
    cuotaNumero: 1,
    monto: 500,
    mora: 20.5,
    cuotaAplicada: 479.5,
    medio: "yape",
    referencia: "FLOW-123456",
    pagadoEn: new Date("2026-12-14T15:00:00Z"),
    saldoCuota: 1005.33,
    cuotaPagada: false,
    urlComprobante: "https://ejemplo.pe/prestamos/5/comprobante/7",
  });
  assert.equal(c.asunto, "Pago registrado: cuota 1 de tu préstamo SOL-0033");
  assert.match(c.texto, /Monto pagado: S\/ 500\.00/);
  assert.match(c.texto, /aplicado a mora: S\/ 20\.50/);
  assert.match(c.texto, /N\.º de operación: FLOW-123456/);
  assert.match(c.texto, /Saldo pendiente de la cuota: S\/ 1005\.33/);
  assert.match(c.html, /ANA &lt;b&gt;PEREZ&lt;\/b&gt;/);
  assert.doesNotMatch(c.html, /<b>PEREZ/);
  assert.match(c.html, /href="https:\/\/ejemplo\.pe\/prestamos\/5\/comprobante\/7"/);
});

test("correo de pago: efectivo sin operación y cuota pagada, sin enlace", () => {
  const c = armarCorreoPago({
    comprobante: "REC-000008",
    cliente: "Mi Empresa SAC",
    solicitud: "SOL-0001",
    agencia: "Piura",
    cuotaNumero: 3,
    monto: 100,
    mora: 0,
    cuotaAplicada: 100,
    medio: "efectivo",
    referencia: null,
    pagadoEn: new Date("2026-12-14T15:00:00Z"),
    saldoCuota: 0,
    cuotaPagada: true,
    urlComprobante: null,
  });
  assert.doesNotMatch(c.texto, /operación/);
  assert.match(c.texto, /Saldo pendiente de la cuota: Cuota pagada/);
  assert.doesNotMatch(c.html, /href=/);
});

const comprobanteBase = {
  pagoId: 9, solicitudId: 7, comprobante: "REC-000009", monto: 363.33, moraCobrada: 3.63, abonoCuota: 359.7,
  medio: "efectivo" as const, referencia: null, efectivoRecibido: 400 as number | null,
  pagadoEn: new Date("2026-12-14T15:00:00Z"), numeroCuota: 2, plazoMeses: 3, vencimiento: "2026-12-10",
  solicitud: "SOL-0007", agencia: "Trujillo", cliente: "QUISPE MAMANI CARLOS ALBERTO", tipoDoc: "DNI",
  documento: "45871236", cajero: "Agente Trujillo", correo: "x@correo.com", saldoDespues: 0,
  cuotaCancelada: true, mora: null as import("../src/lib/mora.ts").MoraTrasPago,
};

test("PDF del comprobante: genera un PDF válido aunque el nombre tenga caracteres no soportados", async () => {
  const pdf = await armarPdfPago({ ...comprobanteBase, cliente: "Ñandú Pérez ✓ 山" });
  assert.equal(new TextDecoder().decode(pdf.slice(0, 5)), "%PDF-");
  assert.ok(pdf.length > 1000);
});

test("PDF del comprobante: cubre yape con operación y mora detenida sin errores", async () => {
  const pdf = await armarPdfPago({
    ...comprobanteBase,
    medio: "yape",
    referencia: "FLOW-123456",
    efectivoRecibido: null,
    cuotaCancelada: false,
    saldoDespues: 120.5,
    mora: { tipo: "detenida", hasta: "2026-12-31", reanuda: "2027-01-01", saldo: 120.5 },
  });
  assert.equal(new TextDecoder().decode(pdf.slice(0, 5)), "%PDF-");
});

test("correo de pago: menciona el PDF solo si va adjunto", () => {
  const base = {
    comprobante: "REC-000010", cliente: "Ana", solicitud: "SOL-0001", agencia: "Piura", cuotaNumero: 1,
    monto: 10, mora: 0, cuotaAplicada: 10, medio: "efectivo" as const, referencia: null,
    pagadoEn: new Date("2026-12-14T15:00:00Z"), saldoCuota: 0, cuotaPagada: true, urlComprobante: null,
  };
  assert.match(armarCorreoPago({ ...base, conPdf: true }).texto, /en PDF/);
  assert.doesNotMatch(armarCorreoPago(base).texto, /PDF/);
});
