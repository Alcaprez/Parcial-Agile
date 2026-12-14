import { test } from "node:test";
import assert from "node:assert/strict";
import { interpretarConstancia } from "../src/lib/constancias.ts";

test("lee monto, operación y banco de la constancia", () => {
  const r = interpretarConstancia({ monto: "1,234.50", operacion: "00 123-456", banco: "BCP", fecha: "14/12/2026", de: "Cliente <c@x.pe>" });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.constancia.montoCentimos, 123450);
  assert.equal(r.constancia.referencia, "BCP-00123456");
  assert.equal(r.constancia.fechaTexto, "14/12/2026");
});

test("monto numérico y banco ausente", () => {
  const r = interpretarConstancia({ monto: 10, operacion: "987654" });
  assert.ok(r.ok && r.constancia.montoCentimos === 1000 && r.constancia.referencia === "TRF-987654");
});

test("rechaza monto o operación inválidos", () => {
  assert.equal(interpretarConstancia({ monto: "0", operacion: "123456" }).ok, false);
  assert.equal(interpretarConstancia({ monto: "abc", operacion: "123456" }).ok, false);
  assert.equal(interpretarConstancia({ monto: "10", operacion: "12" }).ok, false);
  assert.equal(interpretarConstancia(null).ok, false);
});

test("el mismo N.º de operación escrito distinto da la misma referencia", () => {
  const refs = ["Nro 4455667", "N° 4455667", "4455667", "Nro. 4455-667", "Operación 4455667", "N\uFFFD 4455667", "N. 4455667"].map((op) => {
    const r = interpretarConstancia({ monto: "2", operacion: op, banco: "Interbank" });
    return r.ok ? r.constancia.referencia : null;
  });
  assert.deepEqual(new Set(refs), new Set(["INTERBANK-4455667"]));
});
