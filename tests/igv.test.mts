// Pruebas del IGV (18 %) que se suma al cobro con Flow. Ejecutar con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { conIgvCentimos, IGV_TASA, igvDe, repartirConIgv, separarIgv } from "../src/lib/igv.ts";
import { armarCorreoPago } from "../src/lib/correoPago.ts";
import { filasComprobante, type DatosComprobante } from "../src/lib/comprobanteVista.ts";

test("igv: la tasa es 18 %", () => {
  assert.equal(IGV_TASA, 0.18);
});

test("igv: S/ 100.00 → IGV S/ 18.00, total S/ 118.00", () => {
  assert.deepEqual(conIgvCentimos(10000), { base: 10000, igv: 1800, total: 11800 });
});

test("igv: se redondea al céntimo y base + igv = total", () => {
  // 3.69 × 0.18 = 0.6642 → 0.66
  assert.deepEqual(conIgvCentimos(369), { base: 369, igv: 66, total: 435 });
  for (const base of [1, 7, 333, 12345, 99999]) {
    const r = conIgvCentimos(base);
    assert.equal(r.base + r.igv, r.total);
    assert.ok(Math.abs(r.igv - base * 0.18) <= 0.5);
  }
});

test("igv: separar un total devuelve la base y el IGV que suman exacto", () => {
  assert.deepEqual(separarIgv(11800), { base: 10000, igv: 1800 });
  assert.deepEqual(separarIgv(435), { base: 369, igv: 66 });
  // Cualquier total, aunque no cuadre al céntimo con el 18 %: base + igv = total y el IGV difiere
  // como mucho en 1 céntimo del 18 % de la base.
  for (let total = 1; total <= 5000; total++) {
    const { base, igv } = separarIgv(total);
    assert.equal(base + igv, total);
    assert.ok(Math.abs(igv - igvDe(base)) <= 1, `total ${total}`);
  }
});

test("igv: un Yape exacto cubre la deuda y su IGV sin exceso", () => {
  assert.deepEqual(repartirConIgv(11800, 10000), { aplicarC: 10000, igvC: 1800, excesoC: 0 });
});

test("igv: un Yape de más cubre deuda + IGV y el resto es exceso", () => {
  assert.deepEqual(repartirConIgv(12000, 10000), { aplicarC: 10000, igvC: 1800, excesoC: 200 });
});

test("igv: un Yape de menos es un pago parcial con su IGV, sin exceso", () => {
  assert.deepEqual(repartirConIgv(5900, 10000), { aplicarC: 5000, igvC: 900, excesoC: 0 });
});

test("igv: el correo muestra el total con IGV y su desglose", () => {
  const correo = armarCorreoPago({
    comprobante: "REC-000001",
    cliente: "Cliente",
    solicitud: "SOL-0001",
    agencia: "Trujillo",
    cuotaNumero: 1,
    monto: 100,
    igv: 18,
    mora: 0,
    cuotaAplicada: 100,
    medio: "yape",
    referencia: "FLOW-123",
    pagadoEn: new Date("2026-12-14T15:00:00Z"),
    saldoCuota: 0,
    cuotaPagada: true,
    urlComprobante: null,
  });
  assert.match(correo.texto, /Monto pagado: S\/ 118\.00/);
  assert.match(correo.texto, /IGV \(18 %\): S\/ 18\.00/);
});

test("igv: el vuelto del comprobante se calcula sobre el total con IGV", () => {
  const filas = filasComprobante({
    comprobante: "REC-000002",
    pagadoEn: "2026-12-14T15:00:00Z",
    agencia: "Trujillo",
    cliente: "Cliente",
    tipoDoc: "DNI",
    documento: "12345678",
    prestamo: "SOL-0001",
    cuota: 1,
    plazoMeses: 6,
    vencimiento: "2026-12-20",
    moraAplicada: 0,
    cuotaAplicada: 100,
    monto: 100,
    igv: 18,
    medio: "efectivo",
    referencia: null,
    efectivoRecibido: 120,
    saldoDespues: 0,
    cuotaCancelada: true,
    mora: null,
    cajero: "Cajero",
  });
  const vuelto = filas.find((f) => f.tipo === "dato" && f.etiqueta === "Vuelto entregado");
  assert.ok(vuelto && vuelto.tipo === "dato" && vuelto.valor.includes("2.00"));
});

test("igv: el comprobante suma el IGV al total pagado; sin IGV no aparece", () => {
  const base: DatosComprobante = {
    comprobante: "REC-000001",
    pagadoEn: "2026-12-14T15:00:00Z",
    agencia: "Trujillo",
    cliente: "Cliente",
    tipoDoc: "DNI",
    documento: "12345678",
    prestamo: "SOL-0001",
    cuota: 1,
    plazoMeses: 6,
    vencimiento: "2026-12-20",
    moraAplicada: 0,
    cuotaAplicada: 100,
    monto: 100,
    igv: 18,
    medio: "yape",
    referencia: "FLOW-123",
    efectivoRecibido: null,
    saldoDespues: 0,
    cuotaCancelada: true,
    mora: null,
    cajero: "Cajero",
  };
  const conIgv = filasComprobante(base);
  assert.ok(conIgv.some((f) => f.tipo === "dato" && f.etiqueta === "IGV (18 %)"));
  const total = conIgv.find((f) => f.tipo === "total");
  assert.ok(total && total.tipo === "total" && total.valor.includes("118.00"));

  const sinIgv = filasComprobante({ ...base, igv: 0 });
  assert.ok(!sinIgv.some((f) => f.tipo === "dato" && f.etiqueta.startsWith("IGV")));
});
