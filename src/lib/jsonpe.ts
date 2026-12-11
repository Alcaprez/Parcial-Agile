/**
 * Cliente de json.pe para consultar los representantes legales de un RUC (SUNAT).
 * Token: https://app.json.pe → variable de entorno JSONPE_TOKEN (solo servidor).
 *
 *   POST https://api.json.pe/api/ruc/representantes   { "ruc": "20552103816" }
 *   Authorization: Bearer <token>
 */
import type { ResultadoConsulta } from "./apiperu";

export type RepresentanteSunat = {
  tipoDocumento: string;
  numeroDocumento: string;
  nombre: string;
  cargo: string;
  desde: string;
  /** false si json.pe devuelve el documento enmascarado (ej. 1*****72). */
  documentoCompleto: boolean;
};

const BASE = (process.env.JSONPE_URL || "https://api.json.pe/api").replace(/\/+$/, "");
const TIMEOUT_MS = 8000;
const texto = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

export async function consultarRepresentantes(ruc: string): Promise<ResultadoConsulta<RepresentanteSunat[]>> {
  const token = process.env.JSONPE_TOKEN;
  if (!token) {
    return {
      ok: false,
      codigo: "sin_token",
      mensaje: "La consulta de representantes no está configurada (falta JSONPE_TOKEN). Ingréselo manualmente.",
    };
  }
  let res: Response;
  try {
    res = await fetch(`${BASE}/ruc/representantes`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ ruc }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return { ok: false, codigo: "no_disponible", mensaje: "No se pudo consultar los representantes. Ingréselo manualmente." };
  }

  if (res.status === 401 || res.status === 403)
    return { ok: false, codigo: "token_invalido", mensaje: "El token de json.pe no es válido o fue desactivado." };
  if (res.status === 429 || res.status === 402)
    return { ok: false, codigo: "limite", mensaje: "Se agotaron las consultas de json.pe. Ingrese el representante manualmente." };
  if (res.status === 404)
    return { ok: false, codigo: "no_encontrado", mensaje: "No se encontraron representantes para ese RUC." };

  let json: { success?: boolean; data?: unknown } | null = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok || !json || json.success === false || !Array.isArray(json.data)) {
    return { ok: false, codigo: "no_disponible", mensaje: "No se pudo obtener los representantes. Ingréselo manualmente." };
  }

  const lista: RepresentanteSunat[] = (json.data as Record<string, unknown>[])
    .map((r) => {
      const numero = texto(r.numero_de_documento);
      return {
        tipoDocumento: texto(r.tipo_de_documento).toUpperCase(),
        numeroDocumento: numero,
        nombre: texto(r.nombre),
        cargo: texto(r.cargo),
        desde: texto(r.fecha_desde),
        documentoCompleto: /^\d{8}$/.test(numero),
      };
    })
    .filter((r) => r.nombre);

  if (lista.length === 0)
    return { ok: false, codigo: "no_encontrado", mensaje: "SUNAT no registra representantes para ese RUC." };
  return { ok: true, datos: lista };
}