// Fecha de registro libre y paso automático a vía judicial tras un año sin pagar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFechaRegistro, validarSolicitud } from "../src/lib/reglas.ts";
import { fechaJudicialAutomatica, MESES_SIN_PAGAR_JUDICIAL, pasaAJudicial } from "../src/lib/judicial.ts";
import { generarCronograma } from "../src/lib/cronograma.ts";
import { calcularDeuda } from "../src/lib/mora.ts";

const sol = (fechaRegistro: string) => ({
  monto: "1000", plazo: "12", fechaRegistro, finalidad: "Capital de trabajo", observaciones: "",
});

test("fecha de registro: libre (años atrás o futura), solo debe ser una fecha real", () => {
  for (const f of ["2021-12-14", "2020-02-29", "1990-01-01", "2026-12-14", "2030-06-30"]) {
    assert.equal(parseFechaRegistro(f), f, f);
    assert.equal(validarSolicitud(sol(f)).fechaRegistro, undefined, f);
  }
  for (const f of ["2021-02-29", "2026-13-01", "2026-04-31", "2026-00-10", "14/12/2026", "abc", "0099-01-01"]) {
    assert.equal(parseFechaRegistro(f), null, f);
  }
  assert.match(validarSolicitud(sol("")).fechaRegistro, /fecha de registro/);
  assert.match(validarSolicitud(sol("2026-02-30")).fechaRegistro, /válida/);
});

test("cronograma: parte de la fecha de registro aunque sea de hace 5 años", () => {
  const c = generarCronograma(1000, 12, 0.03, "2021-12-14");
  assert.equal(c[0].vencimiento, "2022-01-14");
  assert.equal(c[11].vencimiento, "2022-12-14");
  // Sin pagos, hoy esas cuotas están vencidas y con mora
  const d = calcularDeuda(c[0].vencimiento, c[0].total, [], "2026-12-14");
  assert.ok(d.diasAtraso > 365 * 4);
  assert.ok(d.mora > 0);
});

test("judicial automático: un año sin pagar contado desde el último pago o el registro", () => {
  assert.equal(MESES_SIN_PAGAR_JUDICIAL, 12);
  assert.equal(fechaJudicialAutomatica("2025-12-14"), "2026-12-14");
  assert.equal(fechaJudicialAutomatica("2024-02-29"), "2025-02-28"); // como Postgres
  assert.equal(fechaJudicialAutomatica("2021-03-31"), "2022-03-31");
  const hoy = "2026-12-14";
  // Registrado hace un año exacto y nunca pagó: judicial
  assert.equal(pasaAJudicial("2025-12-14", hoy, true), true);
  // Registrado hace 5 años: judicial
  assert.equal(pasaAJudicial("2021-12-14", hoy, true), true);
  // Un día antes de cumplir el año: todavía no
  assert.equal(pasaAJudicial("2025-12-15", hoy, true), false);
  // Pagó hace 3 meses: no
  assert.equal(pasaAJudicial("2026-09-14", hoy, true), false);
  // Sin cuotas vencidas (p. ej. la primera aún no vence): no
  assert.equal(pasaAJudicial("2021-12-14", hoy, false), false);
  // Fecha de registro futura: no
  assert.equal(pasaAJudicial("2027-03-01", hoy, true), false);
});
