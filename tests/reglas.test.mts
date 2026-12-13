// Pruebas de las reglas de cobranza (mora y colores). Ejecutar con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularDeuda, colorCuota } from "../src/lib/mora.ts";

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

test("datos reales SOL-0007: abono de S/ 30 el 08-dic deja deuda de S/ 358.76", () => {
  const d = calcularDeuda("2026-12-01", 363.33, [pago("2026-12-08", 30)], "2026-12-12");
  assert.equal(d.deuda, 358.76);
  assert.equal(d.moraDetenida, true);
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
