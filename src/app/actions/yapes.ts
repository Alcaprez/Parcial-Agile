"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { withTransaction } from "@/lib/db";
import { notificarPago } from "@/lib/correo";
import { usuarioActual, type Rol } from "@/lib/session";
import { aplicarAvisoTx, descartarAvisoTx, marcarExcesoDevueltoTx, type ResultadoDevolucion, type ResultadoGestion } from "@/lib/yapes";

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

export async function marcarExcesoDevuelto(
  avisoId: number,
  medio: string,
  referencia: string,
  nota: string,
): Promise<ResultadoDevolucion> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (!Number.isInteger(avisoId) || avisoId <= 0) return { ok: false, mensaje: "Yape no válido." };
  try {
    return await withTransaction((q) =>
      marcarExcesoDevueltoTx(
        q,
        { id: user.id, rol: user.rol, agenciaId: user.agenciaId },
        avisoId,
        String(medio ?? ""),
        String(referencia ?? ""),
        String(nota ?? ""),
      ),
    );
  } catch (err) {
    console.error("marcarExcesoDevuelto:", err);
    return { ok: false, mensaje: "No se pudo completar por un error del sistema. Intente de nuevo." };
  }
}
