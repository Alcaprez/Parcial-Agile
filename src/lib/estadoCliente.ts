/** Colores de la píldora de estado del cliente (solo la píldora, no la fila). */
export function estiloEstadoCliente(estado: string): { background: string; color: string } {
  switch (estado) {
    case "En Orden":
      return { background: "#d1fae5", color: "#065f46" };
    case "Moroso":
      return { background: "#fee2e2", color: "#b91c1c" };
    case "Extrajudicial":
      return { background: "#fecaca", color: "#991b1b" };
    case "Judicial":
      return { background: "#991b1b", color: "#ffffff" };
    default:
      return { background: "#e5e7eb", color: "#374151" };
  }
}
