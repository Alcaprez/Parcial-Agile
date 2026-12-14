// Arma el correo de confirmación de un pago de cuota. Sin dependencias: se prueba con `npm test`.

export type DatosCorreoPago = {
  comprobante: string;
  cliente: string;
  solicitud: string;
  agencia: string;
  cuotaNumero: number;
  monto: number;
  /** IGV (18 %) cobrado aparte con Flow; 0 o ausente si no hubo. */
  igv?: number;
  mora: number;
  cuotaAplicada: number;
  medio: "efectivo" | "yape" | "transferencia";
  referencia: string | null;
  pagadoEn: Date;
  /** Lo que queda por pagar de la cuota (sin mora). 0 si la cuota quedó pagada. */
  saldoCuota: number;
  cuotaPagada: boolean;
  /** Enlace al comprobante en el sistema (requiere sesión). Null si no hay URL pública configurada. */
  urlComprobante: string | null;
  /** Yape: lo que llegó realmente y lo que se devuelve al cliente. */
  yapeRecibido?: number | null;
  exceso?: number;
  /** Si el correo lleva el comprobante adjunto en PDF. */
  conPdf?: boolean;
};

export type CorreoArmado = { asunto: string; texto: string; html: string };

const NOMBRE_MEDIO = { efectivo: "Efectivo", yape: "Yape", transferencia: "Transferencia" } as const;

const soles = (n: number) => `S/ ${n.toFixed(2)}`;

const escapar = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const fechaLima = (d: Date) =>
  d.toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" });

export function armarCorreoPago(d: DatosCorreoPago): CorreoArmado {
  const filas: [string, string][] = [
    ["Comprobante", d.comprobante],
    ["Cliente", d.cliente],
    ["Préstamo", d.solicitud],
    ["Sucursal", d.agencia],
    ["Cuota", `N.º ${d.cuotaNumero}`],
    ["Medio de pago", NOMBRE_MEDIO[d.medio]],
  ];
  if (d.referencia) filas.push(["N.º de operación", d.referencia]);
  filas.push(
    ["Fecha y hora", fechaLima(d.pagadoEn)],
    ["Monto pagado", soles((Math.round(d.monto * 100) + Math.round((d.igv ?? 0) * 100)) / 100)],
    ["  · aplicado a mora", soles(d.mora)],
    ["  · aplicado a la cuota", soles(d.cuotaAplicada)],
  );
  if (d.igv && d.igv > 0) filas.push(["  · IGV (18 %)", soles(d.igv)]);
  filas.push(["Saldo pendiente de la cuota", d.cuotaPagada ? "Cuota pagada" : soles(d.saldoCuota)]);
  if ((d.exceso ?? 0) > 0 && d.yapeRecibido != null) {
    filas.push(["Yape recibido", soles(d.yapeRecibido)], ["Monto enviado de más (te lo devolvemos)", soles(d.exceso ?? 0)]);
  }

  const asunto = `Pago registrado: cuota ${d.cuotaNumero} de tu préstamo ${d.solicitud}`;

  const texto = [
    `Hola ${d.cliente}, registramos tu pago.`,
    "",
    ...filas.map(([k, v]) => `${k}: ${v}`),
    ...(d.conPdf ? ["", "Adjuntamos tu comprobante de pago en PDF."] : []),
    ...(d.urlComprobante ? ["", `Comprobante: ${d.urlComprobante}`] : []),
    "",
    "Conserva este correo como constancia de tu pago.",
  ].join("\n");

  const tabla = filas
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#555">${escapar(k.trim())}</td>` +
        `<td style="padding:4px 0"><strong>${escapar(v)}</strong></td></tr>`,
    )
    .join("");
  const adjunto = d.conPdf ? `<p>Adjuntamos tu comprobante de pago en PDF.</p>` : "";
  const enlace = d.urlComprobante
    ? `<p><a href="${escapar(d.urlComprobante)}">Ver comprobante en el sistema</a> (requiere iniciar sesión)</p>`
    : "";
  const html =
    `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">` +
    `<h2 style="margin:0 0 8px">Pago registrado</h2>` +
    `<p>Hola ${escapar(d.cliente)}, registramos tu pago.</p>` +
    `<table style="border-collapse:collapse">${tabla}</table>` +
    adjunto +
    enlace +
    `<p style="color:#777">Conserva este correo como constancia de tu pago.</p></div>`;

  return { asunto, texto, html };
}
