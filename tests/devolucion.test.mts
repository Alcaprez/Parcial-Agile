import { test } from "node:test";
import assert from "node:assert/strict";
import { describirDevolucion, puedeDevolver, validarDevolucion } from "../src/lib/devolucion.ts";
import { filasComprobante, type DatosComprobante } from "../src/lib/comprobanteVista.ts";

test("devolución: Yape y transferencia exigen número de operación válido", () => {
  const sin = validarDevolucion("yape", "", "");
  assert.equal(sin.ok, false);
  if (!sin.ok) assert.ok(sin.errores.referencia);

  const corta = validarDevolucion("transferencia", "12", "");
  assert.equal(corta.ok, false);

  const ok = validarDevolucion("yape", " 1234 5678 ", "al mismo número");
  assert.deepEqual(ok, { ok: true, datos: { medio: "yape", referencia: "12345678", nota: "al mismo número" } });
});

test("devolución: efectivo no pide operación y descarta la que venga", () => {
  assert.deepEqual(validarDevolucion("efectivo", "ABC123", ""), {
    ok: true,
    datos: { medio: "efectivo", referencia: null, nota: null },
  });
});

test("devolución: medio desconocido o nota muy larga se rechazan", () => {
  const r = validarDevolucion("plin", "123456", "x".repeat(301));
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.ok(r.errores.medio);
    assert.ok(r.errores.nota);
  }
});

test("devolución: permisos por rol, sucursal y medio", () => {
  const admin = { rol: "administrador" as const, agenciaId: 1 };
  const otroAdmin = { rol: "administrador" as const, agenciaId: 2 };
  const dueno = { rol: "dueno" as const, agenciaId: null };
  const agente = { rol: "agente" as const, agenciaId: 1 };

  assert.equal(puedeDevolver(admin, 1, "efectivo"), null);
  assert.equal(puedeDevolver(admin, 1, "yape"), null);
  assert.equal(puedeDevolver(dueno, 1, "transferencia"), null);
  assert.ok(puedeDevolver(dueno, 1, "efectivo"), "el dueño no tiene caja");
  assert.ok(puedeDevolver(otroAdmin, 1, "yape"), "otra sucursal");
  assert.ok(puedeDevolver(agente, 1, "yape"), "el agente no registra devoluciones");
});

test("devolución: texto para comprobante", () => {
  assert.equal(describirDevolucion("yape", "12345678"), "Yape (op. 12345678)");
  assert.equal(describirDevolucion("efectivo", null), "Efectivo");
  assert.equal(describirDevolucion(null, null), "");
});

test("comprobante: dice por qué medio se devolvió el exceso", () => {
  const d = {
    comprobante: "REC-000010",
    pagadoEn: "2026-12-14T15:30:00Z",
    agencia: "Trujillo",
    cliente: "CLIENTE PRUEBA",
    tipoDoc: "DNI",
    documento: "12345678",
    prestamo: "SOL-0046",
    cuota: 1,
    plazoMeses: 6,
    vencimiento: "2026-12-14",
    moraAplicada: 0,
    cuotaAplicada: 3.69,
    monto: 3.69,
    medio: "yape",
    referencia: "NP-456-ABC123",
    efectivoRecibido: null,
    saldoDespues: 0,
    cuotaCancelada: true,
    mora: null,
    cajero: "Agente Trujillo",
    yapeRecibido: 4,
    exceso: 0.31,
    excesoDevueltoEn: "2026-12-14T16:00:00Z",
    excesoDevueltoComo: "Yape (op. 12345678)",
  } as DatosComprobante;
  const fila = filasComprobante(d).find((f) => f.tipo === "dato" && f.etiqueta.startsWith("Exceso"));
  assert.ok(fila && fila.tipo === "dato" && /devuelto el .* por Yape \(op\. 12345678\)/.test(fila.valor));
});
