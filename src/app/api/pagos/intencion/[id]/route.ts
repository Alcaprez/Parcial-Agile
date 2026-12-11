import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { usuarioActual } from "@/lib/session";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const usuario = await usuarioActual();
  if (!usuario || usuario.rol === "dueno" || !usuario.agenciaId) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const { id } = await context.params;
  const intencionId = Number.parseInt(id, 10);
  if (!Number.isInteger(intencionId) || intencionId <= 0) {
    return NextResponse.json({ error: "ID inválido" }, { status: 400 });
  }

  const filas = await query<{
    estado: string;
    pago_id: number | null;
    solicitud_id: number;
    expirada: boolean;
  }>(
    `SELECT estado, pago_id, solicitud_id, (expira_en <= now()) AS expirada
     FROM intenciones_pago
     WHERE id = $1 AND agencia_id = $2`,
    [intencionId, usuario.agenciaId]
  );

  if (filas.length === 0) {
    return NextResponse.json({ error: "No encontrada" }, { status: 404 });
  }

  const fila = filas[0];
  const estado = fila.estado === "PENDIENTE" && fila.expirada ? "EXPIRADA" : fila.estado;

  return NextResponse.json({
    estado,
    pagoId: fila.pago_id,
    solicitudId: fila.solicitud_id,
  });
}