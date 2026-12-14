// Código QR como matriz de módulos: la página lo dibuja en SVG y el PDF con rectángulos,
// así los dos muestran exactamente el mismo código sin generar imágenes.
import QRCode from "qrcode";

/** Matriz cuadrada: `true` = módulo oscuro. Sin zona de silencio (la agrega quien dibuja). */
export function qrMatriz(texto: string): boolean[][] {
  const { modules } = QRCode.create(texto, { errorCorrectionLevel: "M" });
  const n = modules.size;
  return Array.from({ length: n }, (_, fila) => Array.from({ length: n }, (_, col) => Boolean(modules.get(fila, col))));
}

/** SVG del QR (con zona de silencio de 2 módulos), escalable con CSS. */
export function qrSvg(texto: string): string {
  const m = qrMatriz(texto);
  const borde = 2;
  const lado = m.length + borde * 2;
  let d = "";
  m.forEach((fila, y) =>
    fila.forEach((oscuro, x) => {
      if (oscuro) d += `M${x + borde} ${y + borde}h1v1h-1z`;
    }),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}" shape-rendering="crispEdges" role="img" aria-label="Código QR del recibo"><rect width="${lado}" height="${lado}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
