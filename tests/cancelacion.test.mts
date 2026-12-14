import { test } from "node:test";
import assert from "node:assert/strict";
import { desgloseSaldo, elegirCuotas, planCancelacion } from "../src/lib/cancelacion.ts";

const HOY = "2026-12-14";

test("pagar todo: cuota vencida con mora + cuotas futuras con su interés completo", () => {
  const plan = planCancelacion(
    [
      // Vencida hace 10 días: 1 % diario simple sobre 3.69 → 0.37 de mora.
      { id: 1, numero: 1, total: 3.69, vencimiento: "2026-12-04", pagos: [] },
      { id: 2, numero: 2, total: 3.69, vencimiento: "2027-01-04", pagos: [] },
      { id: 3, numero: 3, total: 3.7, vencimiento: "2027-02-04", pagos: [] },
    ],
    HOY,
  );
  assert.deepEqual(plan, [
    { id: 1, numero: 1, deudaC: 406 },
    { id: 2, numero: 2, deudaC: 369 },
    { id: 3, numero: 3, deudaC: 370 },
  ]);
  assert.equal(plan.reduce((a, c) => a + c.deudaC, 0), 1145);
});

test("pagar todo: respeta lo ya abonado y omite cuotas ya cubiertas", () => {
  const plan = planCancelacion(
    [
      { id: 2, numero: 2, total: 3.69, vencimiento: "2027-01-04", pagos: [{ fecha: "2026-12-10", monto: 1 }] },
      { id: 1, numero: 1, total: 3.69, vencimiento: "2026-12-04", pagos: [{ fecha: "2026-12-04", monto: 3.69 }] },
    ],
    HOY,
  );
  // La cuota 1 ya se pagó completa a tiempo; la 2 debe solo su saldo (sin mora, aún no vence).
  assert.deepEqual(plan, [{ id: 2, numero: 2, deudaC: 269 }]);
});

test("pagar todo: va en orden de cuota aunque lleguen desordenadas", () => {
  const plan = planCancelacion(
    [
      { id: 9, numero: 3, total: 5, vencimiento: "2027-03-01", pagos: [] },
      { id: 7, numero: 1, total: 5, vencimiento: "2027-01-01", pagos: [] },
      { id: 8, numero: 2, total: 5, vencimiento: "2027-02-01", pagos: [] },
    ],
    HOY,
  );
  assert.deepEqual(plan.map((c) => c.numero), [1, 2, 3]);
});

test("desglose: una cuota sin abonos separa capital e interés completos", () => {
  assert.deepEqual(desgloseSaldo(11000, 10000), { capitalC: 10000, interesC: 1000 });
});

test("desglose: un abono parcial se imputa primero al interés", () => {
  // Cuota de 100 + 10 de interés; abonó 4 → queda interés 6 y capital 100.
  assert.deepEqual(desgloseSaldo(10600, 10000), { capitalC: 10000, interesC: 600 });
  // Abonó más que el interés: el interés queda en cero y el resto baja el capital.
  assert.deepEqual(desgloseSaldo(9000, 10000), { capitalC: 9000, interesC: 0 });
});

const PLAN = [
  { id: 1, numero: 1, deudaC: 406 },
  { id: 2, numero: 2, deudaC: 369 },
  { id: 3, numero: 3, deudaC: 370 },
];

test("elegir cuotas: toma siempre las más antiguas, en orden", () => {
  assert.deepEqual(elegirCuotas(PLAN, 1), { ok: true, cuotas: [PLAN[0]] });
  assert.deepEqual(elegirCuotas(PLAN, 2), { ok: true, cuotas: [PLAN[0], PLAN[1]] });
  assert.deepEqual(elegirCuotas(PLAN, 3), { ok: true, cuotas: PLAN });
});

test("elegir cuotas: rechaza cero, negativos, decimales, NaN y más cuotas de las pendientes", () => {
  for (const n of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 4]) {
    const r = elegirCuotas(PLAN, n);
    assert.equal(r.ok, false, `cantidad ${n}`);
    if (!r.ok) assert.equal(r.mensaje, "Elija entre 1 y 3 cuotas.");
  }
});

test("elegir cuotas: sin cuotas pendientes o con una sola", () => {
  assert.deepEqual(elegirCuotas([], 1), { ok: false, mensaje: "Este préstamo ya está pagado." });
  assert.deepEqual(elegirCuotas([PLAN[0]], 2), { ok: false, mensaje: "Solo queda 1 cuota pendiente." });
  assert.deepEqual(elegirCuotas([PLAN[0]], 1), { ok: true, cuotas: [PLAN[0]] });
});
