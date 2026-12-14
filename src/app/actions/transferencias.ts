"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { withTransaction } from "@/lib/db";
import { notificarPago } from "@/lib/correo";
import { usuarioActual } from "@/lib/session";
import { aprobarConstanciaTx, rechazarConstanciaTx, type ResultadoConstancia } from "@/lib/transferencias";

type Q = Parameters<Parameters<typeof withTransaction>[0]>[0];
type Usuario = Parameters<typeof aprobarConstanciaTx>[1];

async function ejecutar(
  nombre: string,
  id: number,
  fn: (q: Q, user: Usuario) => Promise<ResultadoConstancia>,
): Promise<ResultadoConstancia> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!Number.isInteger(id) || id <= 0) return { ok: false, mensaje: "Constancia no válida." };
  try {
    return await withTransaction((q) => fn(q, { id: user.id, rol: user.rol, agenciaId: user.agenciaId }));
  } catch (err) {
    console.error(`${nombre}:`, err);
    return { ok: false, mensaje: "No se pudo completar por un error del sistema. Intente de nuevo." };
  }
}

/** El administrador vio el abono en su banco: se registra el pago y se envía el comprobante. */
export async function aprobarConstancia(id: number, codigoPrestamo: string): Promise<ResultadoConstancia> {
  const r = await ejecutar("aprobarConstancia", id, (q, u) => aprobarConstanciaTx(q, u, id, String(codigoPrestamo ?? "")));
  if (r.ok && r.pagoId) {
    const pagoId = r.pagoId;
    after(() => notificarPago(pagoId));
  }
  return r;
}

export async function rechazarConstancia(id: number, motivo: string): Promise<ResultadoConstancia> {
  return ejecutar("rechazarConstancia", id, (q, u) => rechazarConstanciaTx(q, u, id, String(motivo ?? "")));
}
