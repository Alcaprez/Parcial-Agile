import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { interpretarEventoNotipagos, proveedorYape, verificarFirmaNotipagos } from "../src/lib/notipagos.ts";

const SECRETO = "whsec_prueba_local";
const firmar = (cuerpo: string, t: number, secreto = SECRETO) =>
  `t=${t},v1=${crypto.createHmac("sha256", secreto).update(`${t}.${cuerpo}`).digest("hex")}`;

// Ejemplo de la documentación de NotiPagos (con datos ficticios).
const evento = (data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  id: "evt_3f1c",
  evento: "pago.recibido",
  api_version: "2026-11-16",
  prueba: false,
  data: {
    id: 12345,
    hash_unico: "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d",
    tipo: "yape",
    banco: "BCP",
    monto: 3.69,
    moneda: "PEN",
    remitente: "JUAN PEREZ",
    codigo_seg: "456",
    fecha_notif: "2026-12-14T10:40:09-05:00",
    ...data,
  },
  ...extra,
});

test("notipagos: acepta la firma correcta de t.cuerpo", () => {
  const cuerpo = JSON.stringify(evento());
  const ahora = 1_797_000_000;
  assert.equal(verificarFirmaNotipagos(firmar(cuerpo, ahora), cuerpo, SECRETO, ahora), true);
  assert.equal(verificarFirmaNotipagos(firmar(cuerpo, ahora - 299), cuerpo, SECRETO, ahora), true);
});

test("notipagos: rechaza firma alterada, vieja, de otro secreto o sin secreto", () => {
  const cuerpo = JSON.stringify(evento());
  const ahora = 1_797_000_000;
  const buena = firmar(cuerpo, ahora);
  assert.equal(verificarFirmaNotipagos(buena, cuerpo.replace("3.69", "0.01"), SECRETO, ahora), false);
  assert.equal(verificarFirmaNotipagos(firmar(cuerpo, ahora - 301), cuerpo, SECRETO, ahora), false);
  assert.equal(verificarFirmaNotipagos(firmar(cuerpo, ahora, "otro"), cuerpo, SECRETO, ahora), false);
  assert.equal(verificarFirmaNotipagos(buena, cuerpo, "", ahora), false);
  assert.equal(verificarFirmaNotipagos("", cuerpo, SECRETO, ahora), false);
  assert.equal(verificarFirmaNotipagos("t=abc,v1=xyz", cuerpo, SECRETO, ahora), false);
});

test("notipagos: un Yape se traduce a monto en céntimos y referencia única legible", () => {
  const r = interpretarEventoNotipagos(evento());
  assert.deepEqual(r, {
    tipo: "pago",
    montoCentimos: 369,
    referencia: "NP-456-9A8B7C6D5E4F3A2B1C0D9E8", // máximo 30 caracteres
    remitente: "JUAN PEREZ",
    fechaNotif: "2026-12-14T10:40:09-05:00",
  });
  assert.ok(r.tipo === "pago" && /^[A-Za-z0-9-]{6,30}$/.test(r.referencia));
});

test("notipagos: montos con decimales no pierden céntimos", () => {
  const r = interpretarEventoNotipagos(evento({ monto: 10.61 }));
  assert.equal(r.tipo === "pago" && r.montoCentimos, 1061);
});

test("notipagos: el evento de prueba no registra pagos", () => {
  assert.deepEqual(interpretarEventoNotipagos(evento({ id: 0, monto: 1 }, { prueba: true })), { tipo: "prueba" });
});

test("notipagos: Plin, otra moneda u otros eventos se ignoran", () => {
  assert.equal(interpretarEventoNotipagos(evento({ tipo: "plin" })).tipo, "ignorado");
  assert.equal(interpretarEventoNotipagos(evento({ moneda: "USD" })).tipo, "ignorado");
  assert.equal(interpretarEventoNotipagos(evento({}, { evento: "otro.evento" })).tipo, "ignorado");
  assert.equal(interpretarEventoNotipagos(evento({ monto: 0 })).tipo, "ignorado");
  assert.equal(interpretarEventoNotipagos(null).tipo, "ignorado");
});

test("notipagos: sin código de seguridad la referencia usa solo la huella", () => {
  const r = interpretarEventoNotipagos(evento({ codigo_seg: null, fecha_notif: "no-es-fecha" }));
  assert.ok(r.tipo === "pago");
  assert.equal(r.referencia, "NP-9A8B7C6D5E4F3A2B1C0D9E8F7A6");
  assert.equal(r.fechaNotif, null);
});

test("notipagos: el proveedor de Yape se elige con YAPE_PROVEEDOR", () => {
  assert.equal(proveedorYape({ YAPE_PROVEEDOR: "notipagos" }), "notipagos");
  assert.equal(proveedorYape({ YAPE_PROVEEDOR: " NotiPagos " }), "notipagos");
  assert.equal(proveedorYape({ YAPE_PROVEEDOR: "flow" }), "flow");
  assert.equal(proveedorYape({}), "flow");
});
