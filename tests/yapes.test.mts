import { test } from "node:test";
import assert from "node:assert/strict";
import { repartirYape } from "../src/lib/notipagos.ts";
import { filasComprobante, type DatosComprobante } from "../src/lib/comprobanteVista.ts";
import { armarCorreoPago } from "../src/lib/correoPago.ts";

test("yape: monto exacto se aplica completo, sin exceso", () => {
  assert.deepEqual(repartirYape(369, 369), { aplicarC: 369, excesoC: 0 });
});

test("yape: si llega menos, se aplica todo como pago parcial", () => {
  assert.deepEqual(repartirYape(300, 406), { aplicarC: 300, excesoC: 0 });
});

test("yape: si llega más, nunca se registra más que la deuda y el resto se devuelve", () => {
  assert.deepEqual(repartirYape(500, 369), { aplicarC: 369, excesoC: 131 });
  assert.deepEqual(repartirYape(500, 0), { aplicarC: 0, excesoC: 500 });
});

const base: DatosComprobante = {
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
};

test("comprobante: muestra el Yape recibido y el exceso pendiente o devuelto", () => {
  const pendiente = filasComprobante({ ...base, yapeRecibido: 5, exceso: 1.31, excesoDevueltoEn: null });
  const texto = pendiente.map((f) => (f.tipo === "nota" ? f.texto : `${f.etiqueta}: ${f.valor}`)).join("\n");
  assert.match(texto, /Yape recibido: S\/\s?5\.00/);
  assert.match(texto, /Exceso a devolver al cliente: S\/\s?1\.31 · pendiente/);
  assert.match(texto, /TOTAL PAGADO: S\/\s?3\.69/);

  const devuelto = filasComprobante({ ...base, yapeRecibido: 5, exceso: 1.31, excesoDevueltoEn: "2026-12-14T16:00:00Z" });
  assert.ok(devuelto.some((f) => f.tipo === "dato" && f.etiqueta.startsWith("Exceso") && f.valor.includes("devuelto el")));
});

test("comprobante: sin exceso no aparecen filas extra", () => {
  const filas = filasComprobante({ ...base, yapeRecibido: 3.69, exceso: 0 });
  assert.ok(!filas.some((f) => f.tipo === "dato" && (f.etiqueta === "Yape recibido" || f.etiqueta.startsWith("Exceso"))));
});

test("correo: avisa al cliente del monto enviado de más", () => {
  const m = armarCorreoPago({
    comprobante: "REC-000010",
    cliente: "CLIENTE PRUEBA",
    solicitud: "SOL-0046",
    agencia: "Trujillo",
    cuotaNumero: 1,
    monto: 3.69,
    mora: 0,
    cuotaAplicada: 3.69,
    medio: "yape",
    referencia: "NP-456-ABC123",
    pagadoEn: new Date("2026-12-14T15:30:00Z"),
    saldoCuota: 0,
    cuotaPagada: true,
    urlComprobante: null,
    yapeRecibido: 5,
    exceso: 1.31,
  });
  assert.match(m.texto, /Yape recibido: S\/ 5\.00/);
  assert.match(m.texto, /Monto enviado de más \(te lo devolvemos\): S\/ 1\.31/);
});
