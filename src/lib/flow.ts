import { createHmac } from "node:crypto";

export function firmarFlow(params: Record<string, string | number>, secretKey: string): string {
  // 1. ordena las claves  2. arma "clave+valor" pegado  3. HMAC-SHA256 en hex
  const keys = Object.keys(params).sort();
  const data = keys.map((k) => `${k}${params[k]}`).join("");
  const hmac = createHmac("sha256", secretKey);
  hmac.update(data);
  return hmac.digest("hex");
}
export async function crearOrdenFlow(datos: {
  intencionId: number;
  monto: number; // en soles, ej. 3.69
  descripcion: string; // ej. "Cuota 3 - SOL-0012"
  email: string;
}): Promise<{ url: string; token: string }> {
  const apiKey = process.env.FLOW_API_KEY?.trim();
  const secretKey = process.env.FLOW_SECRET_KEY?.trim();
  const apiUrl = process.env.FLOW_API_URL?.trim().replace(/\/+$/, "");
  const appUrl = process.env.FLOW_APP_URL?.trim().replace(/\/+$/, "");

  if (!apiKey) throw new Error("Falta configurar FLOW_API_KEY.");
  if (!secretKey) throw new Error("Falta configurar FLOW_SECRET_KEY.");
  if (!apiUrl) throw new Error("Falta configurar FLOW_API_URL.");
  if (!appUrl) throw new Error("Falta configurar FLOW_APP_URL.");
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
  };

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
    throw new Error(`Flow respondió HTTP ${response.status}: ${texto}`);
  }

  let result: { url?: unknown; token?: unknown };
  try {
    result = JSON.parse(texto);
  } catch {
    throw new Error(`Flow devolvió una respuesta que no es JSON: ${texto.slice(0, 200)}`);
  }
  if (typeof result.url !== "string" || typeof result.token !== "string") {
    throw new Error(`Flow no devolvió url y token válidos: ${texto.slice(0, 200)}`);
  }
  return { url: result.url, token: result.token };
}