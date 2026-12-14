// "Pagar todo el préstamo": cálculo puro (sin base de datos) para probarlo con npm test.
import { calcularDeuda, type PagoCuota } from "./mora.ts";

/**
 * Cuánto se paga hoy en cada cuota pendiente para dejar el préstamo en cero: su deuda de hoy
 * (mora + saldo). Las cuotas que aún no vencen van con su total, interés incluido. Pura, para pruebas.
 */
export function planCancelacion(
  cuotas: { id: number; numero: number; total: number; vencimiento: string; pagos: PagoCuota[] }[],
  hoy: string,
): { id: number; numero: number; deudaC: number }[] {
  return [...cuotas]
    .sort((x, y) => x.numero - y.numero)
    .map((cu) => ({
      id: cu.id,
      numero: cu.numero,
      deudaC: Math.round(calcularDeuda(cu.vencimiento, cu.total, cu.pagos, hoy).deuda * 100),
    }))
    .filter((c) => c.deudaC > 0);
}
