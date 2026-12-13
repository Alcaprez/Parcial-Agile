import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { consultarEstadoFlow } from "@/lib/flow";

/**
 * Flow devuelve aquí al pagador cuando termina (o abandona) el checkout. Flow suele usar POST con
 * un `token`; se acepta también GET. Esta ruta solo REDIRIGE: el pago real lo registra el webhook.
 */
async function volver(token: string | null) {
  const base = (process.env.FLOW_APP_URL ?? "").trim().replace(/\/+$/, "") || "http://localhost:3000";
  let destino = "/";
  try {
    if (token) {
      const estado = await consultarEstadoFlow(token);
      const id = Number.parseInt(String(estado.commerceOrder), 10);
      if (Number.isInteger(id) && id > 0) {
        const f = await query<{ solicitud_id: number; pago_id: number | null }>(
          "SELECT solicitud_id, pago_id FROM intenciones_pago WHERE id = $1",
          [id],
        );
        if (f[0]) {
          destino = f[0].pago_id
            ? `/prestamos/${f[0].solicitud_id}/comprobante/${f[0].pago_id}`
            : `/prestamos/${f[0].solicitud_id}`;
        }
      }
    }
  } catch (err) {
    console.error("[flow retorno]", err);
  }
  // 303: el navegador sigue con un GET normal (con su cookie de sesión) a la página destino.
  return NextResponse.redirect(new URL(destino, base), 303);
}

export async function POST(req: NextRequest) {
  const cuerpo = new URLSearchParams(await req.text());
  return volver(cuerpo.get("token"));
}

export async function GET(req: NextRequest) {
  return volver(req.nextUrl.searchParams.get("token"));
}
