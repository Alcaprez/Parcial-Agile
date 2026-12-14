// "Pagar todo el préstamo": cálculo puro (sin base de datos) para probarlo con npm test.
import { calcularDeuda, type PagoCuota } from "./mora.ts";

/**
 * Separa el saldo pendiente de una cuota en capital e interés (en céntimos). Lo abonado a la cuota se
 * imputa primero al interés y luego al capital (Código Civil, art. 1257): el interés pendiente es lo
 * que el saldo excede al capital.
 */
export function desgloseSaldo(saldoC: number, capitalC: number): { capitalC: number; interesC: number } {
  const interesC = Math.max(0, saldoC - capitalC);
  return { capitalC: saldoC - interesC, interesC };
}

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

/**
 * Elige las primeras `cantidad` cuotas del plan (siempre las más antiguas: no se puede saltar una
 * cuota). `cantidad` debe ser un entero entre 1 y el número de cuotas pendientes.
 */
export function elegirCuotas<T>(
  plan: T[],
  cantidad: number,
): { ok: true; cuotas: T[] } | { ok: false; mensaje: string } {
  if (plan.length === 0) return { ok: false, mensaje: "Este préstamo ya está pagado." };
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > plan.length) {
    return {
      ok: false,
      mensaje:
        plan.length === 1
          ? "Solo queda 1 cuota pendiente."
          : `Elija entre 1 y ${plan.length} cuotas.`,
    };
  }
  return { ok: true, cuotas: plan.slice(0, cantidad) };
}
