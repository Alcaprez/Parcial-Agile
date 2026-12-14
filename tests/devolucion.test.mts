import { test } from "node:test";
import assert from "node:assert/strict";
import {
  describirDevolucion,
  estadoDevolucion,
  puedeAprobar,
  puedeDevolver,
  validarRechazo,
  validarRegistro,
  validarSolicitud,
} from "../src/lib/devolucion.ts";
import { filasComprobante, type DatosComprobante } from "../src/lib/comprobanteVista.ts";

test("devolución: el estado sale de qué pasos tienen fecha", () => {
  const t = new Date();
  assert.equal(estadoDevolucion({ solicitado_en: null, aprobado_en: null, devuelto_en: null }), "PENDIENTE");
  assert.equal(estadoDevolucion({ solicitado_en: t, aprobado_en: null, devuelto_en: null }), "SOLICITADA");
  assert.equal(estadoDevolucion({ solicitado_en: t, aprobado_en: t, devuelto_en: null }), "APROBADA");
  assert.equal(estadoDevolucion({ solicitado_en: t, aprobado_en: t, devuelto_en: t }), "DEVUELTA");
  // Devoluciones registradas antes de existir la aprobación siguen figurando como devueltas.
  assert.equal(estadoDevolucion({ solicitado_en: null, aprobado_en: null, devuelto_en: t }), "DEVUELTA");
});

test("devolución: la solicitud exige un medio válido y limita la nota", () => {
  assert.deepEqual(validarSolicitud(" Yape ", " al mismo número "), { ok: true, medio: "yape", nota: "al mismo número" });
  assert.deepEqual(validarSolicitud("efectivo", ""), { ok: true, medio: "efectivo", nota: null });
  const r = validarSolicitud("plin", "x".repeat(301));
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.ok(r.errores.medio);
    assert.ok(r.errores.nota);
  }
});

test("devolución: al registrarla, Yape y transferencia exigen n.º de operación; efectivo no", () => {
  assert.equal(validarRegistro("yape", "").ok, false);
  assert.equal(validarRegistro("transferencia", "12").ok, false);
  assert.deepEqual(validarRegistro("yape", " 1234 5678 "), { ok: true, referencia: "12345678" });
  assert.deepEqual(validarRegistro("efectivo", "ABC123"), { ok: true, referencia: null });
});

test("devolución: solo el cajero que cobró la solicita y la devuelve", () => {
  const cajero = { id: 3, rol: "agente" as const, agenciaId: 1 };
  const otroCajero = { id: 4, rol: "agente" as const, agenciaId: 1 };
  const admin = { id: 2, rol: "administrador" as const, agenciaId: 1 };
  const dueno = { id: 1, rol: "dueno" as const, agenciaId: null };
  assert.equal(puedeDevolver(cajero, 3), null);
  assert.ok(puedeDevolver(otroCajero, 3));
  assert.ok(puedeDevolver(admin, 3), "el administrador aprueba, no devuelve cobros ajenos");
  assert.ok(puedeDevolver(dueno, 3));
  assert.equal(puedeDevolver(admin, 2), null, "si el cobro lo hizo el administrador, él es el cajero");
});

test("devolución: aprueba el administrador de la sucursal o el dueño, nunca quien la pidió", () => {
  const cajero = { id: 3, rol: "agente" as const, agenciaId: 1 };
  const admin = { id: 2, rol: "administrador" as const, agenciaId: 1 };
  const otroAdmin = { id: 5, rol: "administrador" as const, agenciaId: 2 };
  const dueno = { id: 1, rol: "dueno" as const, agenciaId: null };
  const delCajero = { solicitado_por: 3, agencia_id: 1 };
  const delAdmin = { solicitado_por: 2, agencia_id: 1 };

  assert.equal(puedeAprobar(admin, delCajero), null);
  assert.equal(puedeAprobar(dueno, delCajero), null);
  assert.ok(puedeAprobar(cajero, delCajero), "nadie aprueba lo suyo");
  assert.ok(puedeAprobar(otroAdmin, delCajero), "otra sucursal");
  assert.match(puedeAprobar(admin, delAdmin) ?? "", /dueño/, "lo del administrador lo aprueba el dueño");
  assert.equal(puedeAprobar(dueno, delAdmin), null);
});

test("devolución: rechazar exige motivo", () => {
  assert.ok(validarRechazo("no"));
  assert.equal(validarRechazo("El cliente pidió aplicarlo a la cuota 2"), null);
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
