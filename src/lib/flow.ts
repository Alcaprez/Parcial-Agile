import { createHmac } from "node:crypto";

/** Firma de Flow: parámetros ordenados por nombre, pegados como nombre+valor, HMAC-SHA256 en hex. */
export function firmarFlow(params: Record<string, string | number>, secretKey: string): string {
  const keys = Object.keys(params).sort();
  const data = keys.map((k) => `${k}${params[k]}`).join("");
  const hmac = createHmac("sha256", secretKey);
  hmac.update(data);
  return hmac.digest("hex");
}

/** true si están definidas las 4 variables que necesita Flow. Si no, la app cae al QR manual. */
export function flowConfigurado(): boolean {
  return Boolean(
    process.env.FLOW_API_KEY?.trim() &&
      process.env.FLOW_SECRET_KEY?.trim() &&
      process.env.FLOW_API_URL?.trim() &&
      process.env.FLOW_APP_URL?.trim(),
  );
}

function configFlow() {
  const apiKey = process.env.FLOW_API_KEY?.trim();
  const secretKey = process.env.FLOW_SECRET_KEY?.trim();
  const apiUrl = process.env.FLOW_API_URL?.trim().replace(/\/+$/, "");
  const appUrl = process.env.FLOW_APP_URL?.trim().replace(/\/+$/, "");
  if (!apiKey) throw new Error("Falta configurar FLOW_API_KEY.");
  if (!secretKey) throw new Error("Falta configurar FLOW_SECRET_KEY.");
  if (!apiUrl) throw new Error("Falta configurar FLOW_API_URL.");
  if (!appUrl) throw new Error("Falta configurar FLOW_APP_URL.");
  return { apiKey, secretKey, apiUrl, appUrl };
}

/** Crea una orden de pago en Flow. Devuelve la URL del checkout (con el QR de monto fijo). */
export async function crearOrdenFlow(datos: {
  intencionId: number;
  monto: number; // en soles, ej. 3.69
  descripcion: string; // ej. "Cuota 3 - SOL-0012"
  email: string;
}): Promise<{ url: string; token: string; flowOrder: number | null }> {
  const { apiKey, secretKey, apiUrl, appUrl } = configFlow();
  if (!Number.isFinite(datos.monto) || datos.monto <= 0) {
    throw new Error("El monto de la orden debe ser mayor a cero.");
  }

  // Se arma UNA vez y es el mismo objeto que se firma y se envía.
  const params: Record<string, string | number> = {
    apiKey,
    commerceOrder: String(datos.intencionId),
    subject: datos.descripcion,
    currency: process.env.FLOW_CURRENCY?.trim() || "PEN",
    amount: Number(datos.monto.toFixed(2)),
    email: datos.email,
    urlConfirmation: `${appUrl}/api/webhooks/flow`,
    urlReturn: `${appUrl}/api/flow/retorno`,
    timeout: 900, // 15 min, igual que la intención de pago
  };
  // Opcional: id del medio de pago (en tu panel de Flow, "Medios de pago"). Salta la pantalla de selección.
  const metodo = process.env.FLOW_PAYMENT_METHOD?.trim();
  if (metodo) params.paymentMethod = Number(metodo);

  const body = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...params, s: firmarFlow(params, secretKey) })) {
    body.set(k, String(v));
  }

  const response = await fetch(`${apiUrl}/payment/create`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  const texto = await response.text();
  if (!response.ok) {
    throw new Error(`Flow respondió HTTP ${response.status}: ${texto.slice(0, 300)}`);
  }

  let result: { url?: unknown; token?: unknown; flowOrder?: unknown };
  try {
    result = JSON.parse(texto);
  } catch {
    throw new Error(`Flow devolvió una respuesta que no es JSON: ${texto.slice(0, 200)}`);
  }
  if (typeof result.url !== "string" || typeof result.token !== "string") {
    throw new Error(`Flow no devolvió url y token válidos: ${texto.slice(0, 200)}`);
  }
  return {
    url: result.url,
    token: result.token,
    flowOrder: typeof result.flowOrder === "number" ? result.flowOrder : null,
  };
}

/** Estado 2 = pagada (1 pendiente, 3 rechazada, 4 anulada). */
export const FLOW_PAGADO = 2;

export type EstadoFlow = {
  flowOrder: number;
  commerceOrder: string;
  status: number;
  amount: number | string;
  currency?: string;
  payer?: string;
  paymentData?: { media?: string; fee?: number | string; amount?: number | string };
};

/** Consulta a Flow el estado real de una orden a partir del token que Flow envía. */
export async function consultarEstadoFlow(token: string): Promise<EstadoFlow> {
  const { apiKey, secretKey, apiUrl } = configFlow();
  const params = { apiKey, token };
  const qs = new URLSearchParams({ ...params, s: firmarFlow(params, secretKey) });
  const response = await fetch(`${apiUrl}/payment/getStatus?${qs.toString()}`, { cache: "no-store" });
  const texto = await response.text();
  if (!response.ok) {
    throw new Error(`Flow getStatus respondió HTTP ${response.status}: ${texto.slice(0, 300)}`);
  }
  try {
    return JSON.parse(texto) as EstadoFlow;
  } catch {
    throw new Error(`Flow getStatus devolvió algo que no es JSON: ${texto.slice(0, 200)}`);
  }
}