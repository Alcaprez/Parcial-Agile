import { test } from "node:test";
import assert from "node:assert/strict";
import { filasComprobante, type DatosComprobante } from "../src/lib/comprobanteVista.ts";
import {
  BREVO_URL,
  componerCorreo,
  correoValido,
  enviarConBrevo,
  leerConfigCorreo,
  puedeEnviarComprobante,
} from "../src/lib/correoComprobante.ts";

const base: DatosComprobante = {
  comprobante: "REC-000020",
  pagadoEn: "2026-12-14T15:30:00Z",
  agencia: "Trujillo",
  cliente: "PAREDES LLAMO CARLOS ENRIQUE",
  tipoDoc: "DNI",
  documento: "12345678",
  prestamo: "SOL-0046",
  cuota: 1,
  plazoMeses: 6,
  vencimiento: "2026-12-14",
  moraAplicada: 0,
  cuotaAplicada: 3.69,
  monto: 3.69,
  medio: "efectivo",
  referencia: null,
  efectivoRecibido: 10,
  saldoDespues: 0,
  cuotaCancelada: true,
  mora: null,
  cajero: "Agente Trujillo",
};

const config = { llave: "clave-de-prueba", remitente: "caja@ejemplo.pe", nombre: "ALGARROBO", url: BREVO_URL };

test("correo: valida direcciones razonables", () => {
  assert.equal(correoValido("cliente@gmail.com"), true);
  assert.equal(correoValido("  ana.rojas@upao.edu.pe "), true);
  assert.equal(correoValido("sin-arroba.com"), false);
  assert.equal(correoValido("a@b"), false);
  assert.equal(correoValido("a b@gmail.com"), false);
  assert.equal(correoValido("a@gmail.com,b@gmail.com"), false);
});

test("correo: envía la sucursal del préstamo o el dueño", () => {
  assert.equal(puedeEnviarComprobante({ rol: "agente", agenciaId: 1 }, 1), true);
  assert.equal(puedeEnviarComprobante({ rol: "administrador", agenciaId: 1 }, 1), true);
  assert.equal(puedeEnviarComprobante({ rol: "agente", agenciaId: 2 }, 1), false);
  assert.equal(puedeEnviarComprobante({ rol: "dueno", agenciaId: null }, 1), true);
});

test("correo: sin llave o remitente no hay configuración", () => {
  assert.equal(leerConfigCorreo({}), null);
  assert.equal(leerConfigCorreo({ BREVO_API_KEY: "x" }), null);
  assert.equal(leerConfigCorreo({ BREVO_API_KEY: " ", CORREO_REMITENTE: "a@b.pe" }), null);
  assert.deepEqual(leerConfigCorreo({ BREVO_API_KEY: "x", CORREO_REMITENTE: "a@b.pe" }), {
    llave: "x",
    remitente: "a@b.pe",
    nombre: "ALGARROBO",
    url: BREVO_URL,
  });
});

test("correo: el contenido es el mismo del comprobante (vuelto y cuota cancelada)", () => {
  const m = componerCorreo(base);
  assert.match(m.asunto, /REC-000020/);
  for (const f of filasComprobante(base)) {
    if (f.tipo !== "nota") assert.ok(m.texto.includes(`${f.etiqueta}: ${f.valor}`), f.etiqueta);
  }
  assert.match(m.texto, /Vuelto entregado: S\/\s?6\.31/);
  assert.match(m.texto, /Estado de la cuota: CANCELADA/);
  assert.match(m.html, /SOL-0046/);
});

test("correo: incluye la nota de mora detenida", () => {
  const m = componerCorreo({
    ...base,
    medio: "yape",
    referencia: "YAPE-123456",
    efectivoRecibido: null,
    cuotaCancelada: false,
    saldoDespues: 1.84,
    mora: { tipo: "detenida", hasta: "2026-12-31", reanuda: "2027-01-01", saldo: 1.84 },
  });
  assert.match(m.texto, /mora detenida hasta el 31\/12\/2026; se reanuda el 01\/01\/2027/);
  assert.doesNotMatch(m.texto, /Vuelto/);
  assert.match(m.texto, /Yape · op\. YAPE-123456/);
});

test("correo: escapa el HTML de los datos", () => {
  const m = componerCorreo({ ...base, cliente: '<script>alert("x")</script> & Cía' });
  assert.doesNotMatch(m.html, /<script>/);
  assert.match(m.html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; Cía/);
});

test("correo: llama a Brevo con la llave en la cabecera y el destinatario", async () => {
  let url = "";
  let init: RequestInit = {};
  const r = await enviarConBrevo({ correo: "cliente@gmail.com", nombre: "Carlos" }, componerCorreo(base), config, async (u, i) => {
    url = u;
    init = i;
    return new Response(JSON.stringify({ messageId: "<abc@relay>" }), { status: 201 });
  });
  assert.deepEqual(r, { ok: true, id: "<abc@relay>" });
  assert.equal(url, "https://api.brevo.com/v3/smtp/email");
  assert.equal((init.headers as Record<string, string>)["api-key"], "clave-de-prueba");
  const cuerpo = JSON.parse(String(init.body));
  assert.deepEqual(cuerpo.to, [{ email: "cliente@gmail.com", name: "Carlos" }]);
  assert.deepEqual(cuerpo.sender, { email: "caja@ejemplo.pe", name: "ALGARROBO" });
  assert.match(cuerpo.subject, /REC-000020/);
});

test("correo: errores de Brevo y de red se informan sin lanzar", async () => {
  const m = componerCorreo(base);
  const llave = await enviarConBrevo({ correo: "c@gmail.com" }, m, config, async () =>
    new Response(JSON.stringify({ message: "Key not found" }), { status: 401 }),
  );
  assert.deepEqual(llave, { ok: false, mensaje: "Brevo rechazó la llave configurada (Key not found)." });
  const remitente = await enviarConBrevo({ correo: "c@gmail.com" }, m, config, async () =>
    new Response(JSON.stringify({ message: "sender not valid" }), { status: 400 }),
  );
  assert.deepEqual(remitente, { ok: false, mensaje: "Brevo no aceptó el envío (sender not valid)." });
  const red = await enviarConBrevo({ correo: "c@gmail.com" }, m, config, async () => {
    throw new Error("sin red");
  });
  assert.equal(red.ok, false);
});
