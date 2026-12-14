import { after, NextRequest, NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";
import { registrarPagoTx } from "@/lib/pagos";
import { consultarEstadoFlow, FLOW_PAGADO } from "@/lib/flow";
import { notificarPago } from "@/lib/correo";

type UsuarioTx = Parameters<typeof registrarPagoTx>[1];

/**
 * Flow avisa aquí (POST, application/x-www-form-urlencoded) con un `token`.
 * No se confía en lo que llega: se consulta a Flow el estado real (llamada firmada con nuestra
 * secretKey) y solo si está pagada y el monto coincide (cuota + IGV) se registra el pago con
 * registrarPagoTx, por el monto de la cuota sin IGV.
 */
export async function POST(req: NextRequest) {
  const cuerpo = new URLSearchParams(await req.text());
  const token = cuerpo.get("token")?.trim();
  if (!token) return NextResponse.json({ ok: false, error: "Falta token" }, { status: 400 });

  try {
    const estado = await consultarEstadoFlow(token);
    if (process.env.WEBHOOK_DEBUG === "true") console.log("[webhook flow] getStatus:", JSON.stringify(estado));

    // Pendiente, rechazada o anulada: no hay nada que registrar (Flow vuelve a avisar si cambia).
    if (estado.status !== FLOW_PAGADO) {
      return NextResponse.json({ ok: true, registrado: false, motivo: `estado Flow ${estado.status}` });
    }

    const intencionId = Number.parseInt(String(estado.commerceOrder), 10);
    if (!Number.isInteger(intencionId) || intencionId <= 0) {
      console.error("[webhook flow] commerceOrder inválido:", estado.commerceOrder);
      return NextResponse.json({ ok: true, registrado: false, motivo: "commerceOrder inválido" });
    }

    const resultado = await withTransaction(async (q) => {
      const filas = await q<{
        id: number;
        cuota_id: number;
        creado_por: number;
        clave_idempotencia: string;
        estado: string;
        monto: string;
        igv: string;
      }>(
        `SELECT id, cuota_id, creado_por, clave_idempotencia, estado, monto, igv
           FROM intenciones_pago WHERE id = $1 FOR UPDATE`,
        [intencionId],
      );
      const it = filas[0];
      if (!it) return { registrado: false as const, motivo: "Intención no encontrada" };
      if (it.estado === "PAGADA") return { registrado: true as const, motivo: "Ya estaba registrada" };

      // El monto de la orden debe ser exactamente el de la intención más su IGV (18 %).
      // A la cuota se aplica solo it.monto; el IGV no reduce la deuda.
      const cobradoC = Math.round(Number(estado.amount) * 100);
      const esperadoC = Math.round(Number(it.monto) * 100) + Math.round(Number(it.igv) * 100);
      if (!Number.isFinite(cobradoC) || cobradoC !== esperadoC) {
        console.error("[webhook flow] monto no coincide", { cobradoC, esperadoC, intencionId });
        return { registrado: false as const, motivo: "El monto cobrado no coincide con la intención" };
      }

      // Si Flow informa cuánto pagó realmente el cliente, no se acepta menos de lo pedido.
      const pagadoFlow = estado.paymentData?.amount;
      if (pagadoFlow != null && !(Math.round(Number(pagadoFlow) * 100) >= esperadoC)) {
        console.error("[webhook flow] pagó menos de lo pedido", { pagadoFlow, esperadoC, intencionId });
        return { registrado: false as const, motivo: "El monto pagado es menor que el de la intención" };
      }

      const us = await q<{ id: number; rol: UsuarioTx["rol"]; agencia_id: number | null }>(
        "SELECT id, rol, agencia_id FROM usuarios WHERE id = $1 AND activo = true",
        [it.creado_por],
      );
      if (!us[0]) return { registrado: false as const, motivo: "Usuario creador inactivo" };

      const referencia = `FLOW-${estado.flowOrder}`; // 6–30 caracteres, como exige la validación de pagos
      const registro = await registrarPagoTx(
        q,
        { id: us[0].id, rol: us[0].rol, agenciaId: us[0].agencia_id },
        it.cuota_id,
        { monto: Number(it.monto).toFixed(2), medio: "yape", referencia },
        it.clave_idempotencia,
      );
      if (!registro.ok) {
        console.error("[webhook flow] no se pudo registrar:", registro.mensaje, { intencionId });
        return { registrado: false as const, motivo: registro.mensaje };
      }

      await q(
        `UPDATE intenciones_pago SET estado = 'PAGADA', pago_id = $1, referencia_recibida = $2 WHERE id = $3`,
        [registro.pagoId, referencia, it.id],
      );
      return {
        registrado: true as const,
        comprobante: registro.comprobante,
        pagoId: registro.pagoId,
        nuevo: !registro.repetido,
      };
    });

    // El correo sale después de responder a Flow y solo la primera vez (Flow puede reintentar el aviso).
    if (resultado.registrado && resultado.nuevo) {
      const pagoId = resultado.pagoId;
      after(() => notificarPago(pagoId));
    }
    return NextResponse.json({ ok: true, ...resultado });
  } catch (err) {
    // 500 para que Flow reintente la notificación.
    console.error("[webhook flow] error:", err);
    return NextResponse.json({ ok: false, error: "Error interno" }, { status: 500 });
  }
}