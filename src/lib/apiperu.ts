/**
 * Cliente de API Perú (https://apiperu.dev) para consultar RENIEC (DNI) y SUNAT (RUC).
 * Plan gratuito: se genera un token en https://apiperu.dev (panel → "Api Tokens") y se
 * guarda en la variable de entorno APIPERU_TOKEN. Nunca se expone al navegador.
 *
 *   POST https://api.apiperu.dev/dni   { "dni": "12345678" }
 *   POST https://api.apiperu.dev/ruc   { "ruc": "20131312955" }
 *   Authorization: Bearer <token>
 */

export type PersonaReniec = { dni: string; nombres: string; apellidos: string };
export type EmpresaSunat = {
  ruc: string;
  razonSocial: string;
  direccion: string;
  estado: string;
  condicion: string;
};

export type ResultadoConsulta<T> =
  | { ok: true; datos: T }
  | {
      ok: false;
      codigo: "sin_token" | "invalido" | "no_encontrado" | "token_invalido" | "limite" | "no_disponible";
      mensaje: string;
    };

const BASE = (process.env.APIPERU_URL || "https://api.apiperu.dev").replace(/\/+$/, "");
const TIMEOUT_MS = 8000;

async function post(ruta: "dni" | "ruc", cuerpo: Record<string, string>): Promise<ResultadoConsulta<Record<string, unknown>>> {
  const token = process.env.APIPERU_TOKEN;
  if (!token) {
    return {
      ok: false,
      codigo: "sin_token",
      mensaje: "La consulta automática no está configurada (falta APIPERU_TOKEN). Ingrese los datos manualmente.",
    };
  }
  let res: Response;
  try {
    res = await fetch(`${BASE}/${ruta}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return {
      ok: false,
      codigo: "no_disponible",
      mensaje: "No se pudo contactar el servicio de consulta. Intente de nuevo o ingrese los datos manualmente.",
    };
  }

  if (res.status === 401 || res.status === 403)
    return { ok: false, codigo: "token_invalido", mensaje: "El token de API Perú no es válido o fue desactivado." };
  if (res.status === 429)
    return { ok: false, codigo: "limite", mensaje: "Se alcanzó el límite de consultas gratuitas. Ingrese los datos manualmente." };
  if (res.status === 404)
    return { ok: false, codigo: "no_encontrado", mensaje: `No se encontró el ${ruta.toUpperCase()} en el registro oficial.` };
  if (res.status === 400 || res.status === 422)
    return { ok: false, codigo: "invalido", mensaje: `El ${ruta.toUpperCase()} ingresado no es válido.` };

  let json: { success?: boolean; data?: Record<string, unknown> } | null = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok || !json) {
    return {
      ok: false,
      codigo: "no_disponible",
      mensaje: "El servicio de consulta no está disponible. Intente de nuevo o ingrese los datos manualmente.",
    };
  }
  if (json.success === false || !json.data) {
    return { ok: false, codigo: "no_encontrado", mensaje: `No se encontró el ${ruta.toUpperCase()} en el registro oficial.` };
  }
  return { ok: true, datos: json.data };
}

const texto = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

export async function consultarDni(dni: string): Promise<ResultadoConsulta<PersonaReniec>> {
  const r = await post("dni", { dni });
  if (!r.ok) return r;
  const nombres = texto(r.datos.nombres);
  const apellidos = `${texto(r.datos.apellido_paterno)} ${texto(r.datos.apellido_materno)}`.trim();
  if (!nombres || !apellidos) {
    return { ok: false, codigo: "no_encontrado", mensaje: "El servicio no devolvió nombres para ese DNI." };
  }
  return { ok: true, datos: { dni, nombres, apellidos } };
}

export async function consultarRuc(ruc: string): Promise<ResultadoConsulta<EmpresaSunat>> {
  const r = await post("ruc", { ruc });
  if (!r.ok) return r;
  const razonSocial = texto(r.datos.nombre_o_razon_social);
  if (!razonSocial) {
    return { ok: false, codigo: "no_encontrado", mensaje: "El servicio no devolvió la razón social para ese RUC." };
  }
  const dir = texto(r.datos.direccion);
  return {
    ok: true,
    datos: {
      ruc,
      razonSocial,
      direccion: dir === "-" ? "" : dir,
      estado: texto(r.datos.estado),
      condicion: texto(r.datos.condicion),
    },
  };
}