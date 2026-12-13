// Pruebas de la búsqueda y filtros de la lista de préstamos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConsulta } from "../src/lib/consulta.ts";

const agente = { rol: "agente", agenciaId: 1 } as const;
const dueno = { rol: "dueno", agenciaId: null } as const;

test("sin texto: vista inicial de la sucursal propia", () => {
  const c = parseConsulta({}, agente);
  assert.deepEqual([c.q, c.agencia, c.estado, c.inicial], ["", "mia", "inicial", true]);
});

test("texto nuevo: busca en todas las sucursales y todos los estados", () => {
  const c = parseConsulta({ q: "0007", qprev: "", agencia: "mia", estado: "inicial" }, agente);
  assert.deepEqual([c.agencia, c.estado, c.inicial], ["todas", "todos", false]);
});

test("mismo texto: los filtros elegidos mandan", () => {
  const c = parseConsulta({ q: "0007", qprev: "0007", agencia: "mia", estado: "pagados" }, agente);
  assert.deepEqual([c.agencia, c.estado], ["mia", "pagados"]);
});

test("sin sucursal (dueno) siempre ve todas", () => {
  const c = parseConsulta({ agencia: "mia" }, dueno);
  assert.equal(c.agencia, "todas");
});

test("filtro por color deja de ser vista inicial", () => {
  const c = parseConsulta({ color: "rojo" }, agente);
  assert.equal(c.color, "rojo");
  assert.equal(c.inicial, false);
});

test("valores inválidos se ignoran", () => {
  const c = parseConsulta({ estado: "xx", color: "azul", agencia: "otra" }, agente);
  assert.deepEqual([c.estado, c.color, c.agencia], ["inicial", null, "mia"]);
});
