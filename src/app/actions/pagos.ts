"use server";

import crypto from "node:crypto";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { query, withTransaction } from "@/lib/db";
import { usuarioActual } from "@/lib/session";
import { registrarPagoTx } from "@/lib/pagos";
import type { ErroresPago, PagoInput } from "@/lib/pagoValidacion";

export type PagoResultado = { ok: false; mensaje: string; errores?: ErroresPago } | undefined;

const CLAVE_RE = /^[A-Za-z0-9-]{16,64}$/;

export async function registrarPago(cuotaId: number, entrada: PagoInput, clave: string): Promise<PagoResultado> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!CLAVE_RE.test(String(clave))) return { ok: false, mensaje: "Solicitud no válida. Recargue la página." };

  let destino: string;
  try {
    const r = await withTransaction((q) =>
      registrarPagoTx(
        q,
        { id: user.id, rol: user.rol, agenciaId: user.agenciaId },
        Number(cuotaId),
        {
          monto: String(entrada?.monto ?? ""),
          medio: String(entrada?.medio ?? ""),
          referencia: String(entrada?.referencia ?? ""),
        },
        clave,
      ),
    );
    if (!r.ok) return r;
    destino = `/prestamos/${r.solicitudId}/comprobante/${r.pagoId}`;
  } catch (err) {
    // Mismo formulario enviado dos veces a la vez: el segundo choca con la clave única.
    if ((err as { code?: string }).code === "23505") {
      const p = await query<{ id: number; solicitud_id: number }>(
        "SELECT id, solicitud_id FROM pagos WHERE clave = $1",
        [clave],
      ).catch(() => []);
      if (p[0]) redirect(`/prestamos/${p[0].solicitud_id}/comprobante/${p[0].id}`);
    }
    console.error("registrarPago:", err);
    return {
      ok: false,
      mensaje: "No se pudo registrar el pago por un error del sistema. Verifique si ya quedó registrado antes de reintentar.",
    };
  }
  redirect(destino);
}

export async function crearIntencionPago(datos: {
  cuotaId: number;
  solicitudId: number;
  montoCentimos: number;
  medio: "yape" | "transferencia";
}) {
  const usuario = await usuarioActual();
  if (!usuario || usuario.rol === "dueno" || !usuario.agenciaId) {
    return { ok: false as const, mensaje: "No tienes permiso para cobrar cuotas." };
  }

  if (!Number.isInteger(datos.montoCentimos) || datos.montoCentimos <= 0) {
    return { ok: false as const, mensaje: "El monto a cobrar debe ser mayor a S/ 0.00." };
  }

  const qrBase = process.env.YAPE_QR_BASE?.trim();
  if (datos.medio === "yape" && !qrBase) {
    return { ok: false as const, mensaje: "Falta configurar YAPE_QR_BASE en .env.local." };
  }

  const clave = crypto.randomUUID();
  const montoDecimal = (datos.montoCentimos / 100).toFixed(2);

  await query(
    `UPDATE intenciones_pago
     SET estado = 'CANCELADA'
     WHERE cuota_id = $1 AND estado = 'PENDIENTE'`,
    [datos.cuotaId],
  );

  const filas = await query<{ id: number }>(
    `INSERT INTO intenciones_pago
       (cuota_id, solicitud_id, agencia_id, creado_por, medio, monto, clave_idempotencia, expira_en)
     VALUES ($1, $2, $3, $4, $5, $6::numeric(12,2), $7, now() + interval '15 minutes')
     RETURNING id`,
    [
      datos.cuotaId,
      datos.solicitudId,
      usuario.agenciaId,
      usuario.id,
      datos.medio,
      montoDecimal,
      clave,
    ],
  );

  const qrDataUrl =
    datos.medio === "yape" && qrBase
      ? await QRCode.toDataURL(qrBase, { width: 260, margin: 2 })
      : null;

  return {
    ok: true as const,
    intencionId: filas[0].id,
    montoMostrar: montoDecimal,
    qrDataUrl,
    claveIdempotencia: clave,
    cuentaBanco: process.env.CUENTA_BANCARIA_INFO ?? "Cuenta bancaria no configurada",
  };
}