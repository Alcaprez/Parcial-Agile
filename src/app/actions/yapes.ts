"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { withTransaction } from "@/lib/db";
import { notificarPago } from "@/lib/correo";
import { usuarioActual, type Rol } from "@/lib/session";
import {
  aplicarAvisoTx,
  cancelarSolicitudTx,
  decidirDevolucionTx,
  descartarAvisoTx,
  registrarDevolucionTx,
  solicitarDevolucionTx,
  type ResultadoDevolucion,
  type ResultadoGestion,
} from "@/lib/yapes";

export type YapeResultado = ResultadoGestion;

type Q = Parameters<Parameters<typeof withTransaction>[0]>[0];
type UsuarioTx = { id: number; rol: Rol; agenciaId: number | null };

async function ejecutar(
  nombre: string,
  avisoId: number,
  fn: (q: Q, user: UsuarioTx) => Promise<ResultadoGestion>,
): Promise<YapeResultado> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!Number.isInteger(avisoId) || avisoId <= 0) return { ok: false, mensaje: "Yape no válido." };
  try {
    return await withTransaction((q) => fn(q, { id: user.id, rol: user.rol, agenciaId: user.agenciaId }));
  } catch (err) {
    console.error(`${nombre}:`, err);
    return { ok: false, mensaje: "No se pudo completar por un error del sistema. Intente de nuevo." };
  }
}

/** Aplica un Yape sin asignar a la cuota pendiente más antigua del préstamo indicado. */
export async function aplicarYape(avisoId: number, codigoPrestamo: string): Promise<YapeResultado> {
  const r = await ejecutar("aplicarYape", avisoId, (q, user) => aplicarAvisoTx(q, user, avisoId, String(codigoPrestamo ?? "")));
  if (r.ok && r.pagoId) {
    const pagoId = r.pagoId;
    after(() => notificarPago(pagoId));
  }
  return r;
}

export async function descartarYape(avisoId: number, motivo: string): Promise<YapeResultado> {
  return ejecutar("descartarYape", avisoId, (q, user) => descartarAvisoTx(q, user, avisoId, String(motivo ?? "")));
}

async function devolucion(
  nombre: string,
  avisoId: number,
  fn: (q: Q, user: UsuarioTx) => Promise<ResultadoDevolucion>,
): Promise<ResultadoDevolucion> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!Number.isInteger(avisoId) || avisoId <= 0) return { ok: false, mensaje: "Yape no válido." };
  try {
    return await withTransaction((q) => fn(q, { id: user.id, rol: user.rol, agenciaId: user.agenciaId }));
  } catch (err) {
    console.error(`${nombre}:`, err);
    return { ok: false, mensaje: "No se pudo completar por un error del sistema. Intente de nuevo." };
  }
}

/** Paso 1 (cajero que cobró): pedir la devolución y el medio. */
export async function solicitarDevolucion(avisoId: number, medio: string, nota: string): Promise<ResultadoDevolucion> {
  return devolucion("solicitarDevolucion", avisoId, (q, user) =>
    solicitarDevolucionTx(q, user, avisoId, String(medio ?? ""), String(nota ?? "")),
  );
}

/** El cajero retira su solicitud para pedirla por otro medio. */
export async function cancelarDevolucion(avisoId: number): Promise<ResultadoDevolucion> {
  return devolucion("cancelarDevolucion", avisoId, (q, user) => cancelarSolicitudTx(q, user, avisoId));
}

/** Paso 2 (administrador o dueño): aprobar, o rechazar con motivo. */
export async function decidirDevolucion(avisoId: number, aprobar: boolean, motivo: string): Promise<ResultadoDevolucion> {
  return devolucion("decidirDevolucion", avisoId, (q, user) =>
    decidirDevolucionTx(q, user, avisoId, aprobar === true, String(motivo ?? "")),
  );
}

/** Paso 3 (cajero que cobró): registrar que ya devolvió el dinero. */
export async function registrarDevolucion(avisoId: number, referencia: string): Promise<ResultadoDevolucion> {
  return devolucion("registrarDevolucion", avisoId, (q, user) =>
    registrarDevolucionTx(q, user, avisoId, String(referencia ?? "")),
  );
}
