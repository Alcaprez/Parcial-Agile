import { test } from "node:test";
import assert from "node:assert/strict";
import { correoValido, leerConfigSmtp, puedeEnviarComprobante } from "../src/lib/correoComprobante.ts";

test("correo: valida direcciones razonables", () => {
  assert.equal(correoValido("cliente@gmail.com"), true);
  assert.equal(correoValido("  ana.rojas@upao.edu.pe "), true);
  assert.equal(correoValido("sin-arroba.com"), false);
  assert.equal(correoValido("a@b"), false);
  assert.equal(correoValido("a b@gmail.com"), false);
  assert.equal(correoValido("a@gmail.com,b@gmail.com"), false);
});

test("correo: reenvía la sucursal del préstamo o el dueño", () => {
  assert.equal(puedeEnviarComprobante({ rol: "agente", agenciaId: 1 }, 1), true);
  assert.equal(puedeEnviarComprobante({ rol: "administrador", agenciaId: 1 }, 1), true);
  assert.equal(puedeEnviarComprobante({ rol: "agente", agenciaId: 2 }, 1), false);
  assert.equal(puedeEnviarComprobante({ rol: "dueno", agenciaId: null }, 1), true);
});

test("correo: SMTP genérico (Brevo) exige usuario, clave y remitente", () => {
  const brevo = { SMTP_HOST: "smtp-relay.brevo.com", SMTP_PORT: "587", SMTP_USER: "u@x.pe", SMTP_PASS: "clave" };
  assert.equal(leerConfigSmtp(brevo), null); // falta CORREO_REMITENTE
  assert.deepEqual(leerConfigSmtp({ ...brevo, CORREO_REMITENTE: "caja@x.pe" }), {
    host: "smtp-relay.brevo.com",
    puerto: 587,
    seguro: false,
    usuario: "u@x.pe",
    clave: "clave",
    remitente: "caja@x.pe",
  });
  assert.equal(leerConfigSmtp({ ...brevo, SMTP_PASS: " ", CORREO_REMITENTE: "caja@x.pe" }), null);
});

test("correo: Gmail usa su propia cuenta como remitente y el puerto 465", () => {
  assert.equal(leerConfigSmtp({}), null);
  assert.deepEqual(leerConfigSmtp({ GMAIL_USER: "yo@gmail.com", GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop" }), {
    host: "smtp.gmail.com",
    puerto: 465,
    seguro: true,
    usuario: "yo@gmail.com",
    clave: "abcdefghijklmnop",
    remitente: "yo@gmail.com",
  });
});

test("enviar a otro correo: se valida igual que el registrado", () => {
  assert.equal(correoValido("otro.destino@hotmail.com"), true);
  assert.equal(correoValido(""), false);
  assert.equal(correoValido("otro@"), false);
  assert.equal(correoValido("a@b.c"), false);
  assert.equal(correoValido("uno@gmail.com; dos@gmail.com"), false);
});
