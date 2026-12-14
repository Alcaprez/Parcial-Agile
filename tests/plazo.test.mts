// Plazo del préstamo: el cliente elige de 1 a 50 meses; el monto, hasta su límite disponible.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PLAZO_MAXIMO, PLAZO_MINIMO, acotarPlazo, montoMinimoParaPlazo, parsePlazo, validarSolicitud,
} from "../src/lib/reglas.ts";
import { generarCronograma } from "../src/lib/cronograma.ts";

const sol = (monto: string, plazo: string) => ({
  monto, plazo, fechaRegistro: "2026-12-14", finalidad: "Capital de trabajo", observaciones: "",
});

test("plazo: cualquier entero de 1 a 50 meses", () => {
  assert.equal(PLAZO_MINIMO, 1);
  assert.equal(PLAZO_MAXIMO, 50);
  for (let n = 1; n <= 50; n++) assert.equal(parsePlazo(String(n)), n);
  for (const malo of ["", "0", "51", "60", "100", "-3", "2.5", "abc", "1e1", " "]) assert.equal(parsePlazo(malo), null, malo);
  assert.equal(parsePlazo(" 7 "), 7);
});

test("plazo: los botones − / + no salen de 1 a 50", () => {
  assert.equal(acotarPlazo(0), 1);
  assert.equal(acotarPlazo(-5), 1);
  assert.equal(acotarPlazo(51), 50);
  assert.equal(acotarPlazo(99), 50);
  assert.equal(acotarPlazo(17), 17);
  assert.equal(acotarPlazo(Number.NaN), 1);
});

test("solicitud: valida el plazo con mensajes claros", () => {
  assert.equal(validarSolicitud(sol("1000", "7")).plazo, undefined);
  assert.equal(validarSolicitud(sol("1000", "1")).plazo, undefined);
  assert.equal(validarSolicitud(sol("1000", "50")).plazo, undefined);
  assert.match(validarSolicitud(sol("1000", "")).plazo, /cuántos meses/);
  assert.match(validarSolicitud(sol("1000", "51")).plazo, /entre 1 y 50/);
  assert.match(validarSolicitud(sol("1000", "0")).plazo, /entre 1 y 50/);
  assert.match(validarSolicitud(sol("1000", "2.5")).plazo, /entero/);
  // El plazo ya no depende de tablas por monto: S/ 300 a 50 meses es válido
  assert.equal(validarSolicitud(sol("300", "50")).plazo, undefined);
});

test("solicitud: al menos S/ 1 de capital por mes (evita cuotas de S/ 0.00)", () => {
  assert.equal(montoMinimoParaPlazo(50), 50);
  assert.match(validarSolicitud(sol("10", "50")).plazo, /monto mínimo es S\/\s?50\.00/);
  assert.equal(validarSolicitud(sol("50", "50")).plazo, undefined);
  // Un monto inválido muestra su propio error, no el del plazo
  assert.equal(validarSolicitud(sol("abc", "12")).plazo, undefined);
  assert.ok(validarSolicitud(sol("abc", "12")).monto);
});

test("cronograma: con el monto mínimo para cada plazo todas las cuotas son > 0 y cuadra el capital", () => {
  for (let plazo = 1; plazo <= 50; plazo++) {
    for (const monto of [montoMinimoParaPlazo(plazo), 1234.56, 10000]) {
      const c = generarCronograma(monto, plazo, 0.03, "2026-12-14");
      assert.equal(c.length, plazo);
      assert.ok(c.every((x) => x.total > 0 && x.capital > 0), `${monto} a ${plazo}`);
      assert.equal(c.reduce((a, x) => a + Math.round(x.capital * 100), 0), Math.round(monto * 100));
    }
  }
});
