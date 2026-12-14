// Pruebas de las etiquetas de estado (préstamos y clientes). Ejecutar con: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { etiquetaEstado } from "../src/lib/etiquetasCobranza.ts";
import { estiloEstadoCliente } from "../src/lib/estadoCliente.ts";

test("estado de la lista: judicial con mora se muestra como Judicial", () => {
  assert.equal(etiquetaEstado("rojo", "Judicial"), "Judicial");
});

test("estado de la lista: moroso normal sigue como Moroso", () => {
  assert.equal(etiquetaEstado("rojo", "Moroso"), "Moroso");
});

test("estado de la lista: judicial pagado o sin mora no cambia la etiqueta de la cuota", () => {
  assert.equal(etiquetaEstado("negro", "Judicial"), "Pagada");
  assert.equal(etiquetaEstado("verde", "Judicial"), "Vence esta semana");
});

test("píldora del cliente: cada estado tiene su color", () => {
  assert.equal(estiloEstadoCliente("Judicial").background, "#991b1b");
  assert.equal(estiloEstadoCliente("Moroso").background, "#fee2e2");
  assert.equal(estiloEstadoCliente("En Orden").background, "#d1fae5");
});
