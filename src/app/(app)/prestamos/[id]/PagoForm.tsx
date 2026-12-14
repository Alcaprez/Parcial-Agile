"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { crearIntencionPago, registrarPago } from "@/app/actions/pagos";
import { simularPago } from "@/lib/mora";
import PagarTodoBtn, { type PagarTodoDatos } from "./PagarTodoBtn";
import { fechaCorta } from "@/lib/etiquetasCobranza";
import {
  MEDIOS_PAGO,
  ETIQUETA_MEDIO,
  parseMontoCentimos,
  validarPago,
  errorMontoRecibido,
  type ErroresPago,
} from "@/lib/pagoValidacion";
import { IGV_ETIQUETA, igvDe } from "@/lib/igv";

const soles = (n: number) =>
  new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(n);

interface IntencionActiva {
  intencionId: number;
  medio: "yape" | "transferencia";
  /** Monto que se aplica a la cuota (sin IGV). */
  montoMostrar: string;
  /** IGV (18 %) que se suma al cobro. */
  igvMostrar: string | null;
  /** Lo que paga el cliente: montoMostrar + IGV. */
  totalCobrar: string;
  qrDataUrl: string | null;
  flowUrl: string | null;
  /** El pago se marca solo al llegar el aviso de NotiPagos. */
  confirmacionAutomatica: boolean;
  claveIdempotencia: string;
  cuentaBanco: string;
}

export default function PagoForm({
  cuotaId,
  numero,
  saldo,
  mora,
  deuda,
  moraDetenida,
  diasAtraso,
  hoy,
  apruebaTransferencia,
  pagarTodo,
}: {
  cuotaId: number;
  numero: number;
  saldo: number;
  mora: number;
  deuda: number;
  moraDetenida: boolean;
  diasAtraso: number;
  hoy: string;
  /** Solo el administrador puede aprobar a mano una transferencia (respaldo si no llega el aviso). */
  apruebaTransferencia: boolean;
  /** Si quedan varias cuotas: opción de cancelar todo el préstamo de una vez (efectivo). */
  pagarTodo?: PagarTodoDatos | null;
}) {
  const router = useRouter();
  const [monto, setMonto] = useState(deuda.toFixed(2));
  const [medio, setMedio] = useState("efectivo");
  const [recibido, setRecibido] = useState("");
  const [errorRecibido, setErrorRecibido] = useState<string | undefined>(undefined);
  const [referencia, setReferencia] = useState("");
  const [errores, setErrores] = useState<ErroresPago>({});
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);

  // Estado del cobro digital (Yape QR / Transferencia con webhook)
  const [intencion, setIntencion] = useState<IntencionActiva | null>(null);
  const [estadoDigital, setEstadoDigital] = useState<"PENDIENTE" | "PAGADA" | "EXPIRADA">("PENDIENTE");
  const [mostrarManual, setMostrarManual] = useState(false);
  // El cajero escribe cuánto figura en la cuenta antes de confirmar a mano.
  const [montoBanco, setMontoBanco] = useState("");
  const [copiado, setCopiado] = useState<"monto" | "cuenta" | null>(null);

  const [pending, start] = useTransition();
  // Clave para efectivo; para cobros digitales se usa intencion.claveIdempotencia.
  const clave = useRef<string>(crypto.randomUUID());

  const deudaC = Math.round(deuda * 100);
  const montoC = parseMontoCentimos(monto);
  const queda = montoC !== null && montoC <= deudaC ? (deudaC - montoC) / 100 : null;
  const aMora = montoC !== null ? Math.min(montoC, Math.round(mora * 100)) / 100 : 0;
  // Qué pasará con la mora si se cobra este monto (mismas reglas que el servidor).
  const sim =
    montoC !== null && montoC > 0 && montoC <= deudaC
      ? simularPago({ saldo, mora, diasAtraso }, montoC / 100, hoy)
      : null;

  // Todo pago lleva IGV (18 %): el monto se aplica a la deuda y el cliente paga monto + IGV.
  const igvC = montoC !== null && montoC > 0 ? igvDe(montoC) : 0;
  const totalC = montoC !== null ? montoC + igvC : null;

  const recibidoC = recibido.trim() ? parseMontoCentimos(recibido) : null;
  const vuelto =
    medio === "efectivo" && recibidoC !== null && totalC !== null && recibidoC >= totalC
      ? (recibidoC - totalC) / 100
      : null;

  // Polling cada 2.5 s mientras el modal digital esté esperando pago real
  useEffect(() => {
    if (!intencion || estadoDigital !== "PENDIENTE") return;

    let activo = true;
    const consultar = async () => {
      try {
        const res = await fetch(`/api/pagos/intencion/${intencion.intencionId}`, {
          cache: "no-store",
        });
        if (!res.ok || !activo) return;
        const data = (await res.json()) as {
          estado: "PENDIENTE" | "PAGADA" | "EXPIRADA" | "CANCELADA";
          pagoId: number | null;
          solicitudId: number;
        };
        if (!activo) return;

        if (data.estado === "PAGADA" && data.pagoId) {
          setEstadoDigital("PAGADA");
          router.refresh();
          router.push(`/prestamos/${data.solicitudId}/comprobante/${data.pagoId}`);
        } else if (data.estado === "EXPIRADA" || data.estado === "CANCELADA") {
          setEstadoDigital("EXPIRADA");
        }
      } catch {
        // Reintenta silenciosamente en el siguiente intervalo
      }
    };

    const timer = setInterval(consultar, 2500);
    return () => {
      activo = false;
      clearInterval(timer);
    };
  }, [intencion, estadoDigital, router]);

  function copiarTexto(texto: string, tipo: "monto" | "cuenta") {
    navigator.clipboard?.writeText(texto).then(() => {
      setCopiado(tipo);
      setTimeout(() => setCopiado(null), 1500);
    });
  }

  function alEnviar(e: React.FormEvent) {
    e.preventDefault();
    setMensaje(null);
    setErrorRecibido(undefined);

    if (medio === "efectivo") {
      const errs = validarPago({ monto, medio, referencia: "" }, deudaC);
      setErrores(errs);

      if (recibido.trim()) {
        if (recibidoC === null) {
          setErrorRecibido("Ingrese un monto recibido válido.");
          return;
        }
        if (totalC !== null && recibidoC < totalC) {
          setErrorRecibido("El monto recibido no puede ser menor al total a pagar (con IGV).");
          return;
        }
      }

      if (Object.keys(errs).length === 0) setConfirmando(true);
      return;
    }

    // Yape o Transferencia: primero validamos solo el monto antes de abrir el cobro digital
    const errsMonto = validarPago({ monto, medio: "efectivo", referencia: "" }, deudaC);
    setErrores(errsMonto);
    if (Object.keys(errsMonto).length > 0 || montoC === null) return;

    start(async () => {
      const res = await crearIntencionPago({
        cuotaId,
        montoCentimos: montoC,
        medio: medio as "yape" | "transferencia",
      });

      if (!res.ok) {
        setMensaje(res.mensaje);
        return;
      }

      setReferencia("");
      setErrores({});
      setMostrarManual(false);
      setMontoBanco("");
      setEstadoDigital("PENDIENTE");
      setIntencion({
        intencionId: res.intencionId,
        medio: medio as "yape" | "transferencia",
        montoMostrar: res.montoMostrar,
        igvMostrar: res.igvMostrar,
        totalCobrar: res.totalCobrar,
        qrDataUrl: res.qrDataUrl,
        flowUrl: res.flowUrl,
        confirmacionAutomatica: res.confirmacionAutomatica,
        claveIdempotencia: res.claveIdempotencia,
        cuentaBanco: res.cuentaBanco,
      });
    });
  }

  function confirmarEfectivo() {
    start(async () => {
      const r = await registrarPago(
        cuotaId,
        { monto, medio: "efectivo", referencia: "", montoRecibido: recibido },
        clave.current,
      );
      if (r && !r.ok) {
        setConfirmando(false);
        setMensaje(r.mensaje);
        if (r.errores) setErrores(r.errores);
        if (r.errores?.montoRecibido) setErrorRecibido(r.errores.montoRecibido);
      }
    });
  }

  function confirmarManualDigital() {
    if (!intencion) return;
    setMensaje(null);
    const errs = validarPago(
      { monto: intencion.montoMostrar, medio: intencion.medio, referencia },
      deudaC,
    );
    // En la cuenta figura lo que pagó el cliente (con IGV si fue por Flow).
    const errorBanco = errorMontoRecibido(montoBanco, intencion.totalCobrar);
    if (errorBanco) errs.montoRecibido = errorBanco;
    setErrores(errs);
    if (Object.keys(errs).length > 0) return;

    start(async () => {
      // Usa la misma claveIdempotencia de la intención para evitar cobros dobles si llega el webhook
      const r = await registrarPago(
        cuotaId,
        { monto: intencion.montoMostrar, medio: intencion.medio, referencia, montoRecibido: montoBanco },
        intencion.claveIdempotencia,
      );
      if (r && !r.ok) {
        setMensaje(r.mensaje);
        if (r.errores) setErrores(r.errores);
      }
    });
  }

  return (
    <form onSubmit={alEnviar} noValidate id="pago">
      <div className="panel">
        <h2 style={{ fontSize: 16, margin: "0 0 12px" }}>Registrar pago — cuota {numero}</h2>

        <dl className="detalle" style={{ marginBottom: 16 }}>
          <div>
            <dt>Saldo de la cuota</dt>
            <dd>{soles(saldo)}</dd>
          </div>
          <div>
            <dt>Mora acumulada (1 % diario)</dt>
            <dd>{soles(mora)}</dd>
          </div>
          <div>
            <dt>Total para cancelar hoy</dt>
            <dd>
              <strong>{soles(deuda)}</strong>
            </dd>
          </div>
        </dl>

        {moraDetenida && (
          <div className="aviso warn" role="status">
            Ya hubo una amortización este mes: la mora está detenida hasta fin de mes y se reanuda el día 1 del mes siguiente sobre el saldo.
          </div>
        )}
        {sim && diasAtraso > 0 && !moraDetenida && (
          <div className={`aviso ${sim.amortiza || sim.cancela ? "ok" : "warn"}`} role="status">
            {sim.cancela
              ? "Con este pago la cuota queda cancelada."
              : sim.amortiza
                ? `Amortización: cubre toda la mora y al menos el 25 % del saldo. La mora queda detenida hasta el ${fechaCorta(sim.detenidaHasta ?? hoy)} y se reanuda el ${fechaCorta(sim.reanudaEl ?? hoy)} sobre el saldo restante (${soles(sim.saldoRestante)}).`
                : `Para detener la mora este mes hay que pagar toda la mora y al menos el 25 % del saldo de la cuota: faltan ${soles(sim.faltaParaAmortizar)} más. Mientras tanto la mora seguirá corriendo.`}
          </div>
        )}
        {mensaje && (
          <div className="aviso err" role="alert">
            {mensaje}
          </div>
        )}

        <div className="grid">
          <div className="campo">
            <label htmlFor="monto">Monto a pagar (S/) *</label>
            <input
              id="monto"
              inputMode="decimal"
              value={monto}
              onChange={(e) => {
                setMonto(e.target.value);
                setErrores((p) => ({ ...p, monto: undefined }));
              }}
              className={errores.monto ? "invalido" : ""}
              aria-invalid={Boolean(errores.monto)}
              autoComplete="off"
            />
            {errores.monto ? (
              <span className="error">{errores.monto}</span>
            ) : (
              <span className="ayuda">
                Puede pagar todo o una parte. Todo pago se aplica primero a la mora y luego a la cuota.
              </span>
            )}
            {totalC !== null && montoC !== null && montoC > 0 && montoC <= deudaC && (
              <span className="ayuda">
                + {IGV_ETIQUETA}: {soles(igvC / 100)} · <strong>Total a cobrar: {soles(totalC / 100)}</strong>
              </span>
            )}
          </div>

          <div className="campo">
            <label id="medio-lbl">Medio de pago *</label>
            <div className="medios" role="radiogroup" aria-labelledby="medio-lbl">
              {MEDIOS_PAGO.map((m) => (
                <label key={m.valor}>
                  <input
                    type="radio"
                    name="medio"
                    value={m.valor}
                    checked={medio === m.valor}
                    onChange={() => {
                      setMedio(m.valor);
                      setErrores((p) => ({ ...p, medio: undefined, referencia: undefined }));
                      setErrorRecibido(undefined);
                    }}
                  />
                  {m.etiqueta}
                </label>
              ))}
            </div>
            {errores.medio && <span className="error">{errores.medio}</span>}
          </div>

          {medio === "efectivo" && (
            <div className="campo">
              <label htmlFor="recibido">Monto recibido en ventanilla (S/)</label>
              <input
                id="recibido"
                inputMode="decimal"
                placeholder="Ej. 20.00 (opcional)"
                value={recibido}
                onChange={(e) => {
                  setRecibido(e.target.value);
                  setErrorRecibido(undefined);
                }}
                className={errorRecibido ? "invalido" : ""}
                aria-invalid={Boolean(errorRecibido)}
                autoComplete="off"
              />
              {errorRecibido ? (
                <span className="error">{errorRecibido}</span>
              ) : vuelto !== null ? (
                <span className="ayuda">
                  Vuelto a entregar: <strong>{soles(vuelto)}</strong>
                </span>
              ) : (
                <span className="ayuda">Opcional: calcule el vuelto antes de emitir el recibo.</span>
              )}
            </div>
          )}
        </div>

        <div className="acciones">
          <button className="btn" type="submit" disabled={pending}>
            {pending
              ? "Preparando…"
              : medio === "yape"
                ? "Generar QR de Yape"
                : medio === "transferencia"
                  ? "Generar cobro por transferencia"
                  : "Registrar pago en efectivo"}
          </button>
          <button
            className="btn sec"
            type="button"
            onClick={() => {
              setMonto(deuda.toFixed(2));
              setErrores((p) => ({ ...p, monto: undefined }));
            }}
          >
            Toda la cuota ({soles(deuda)})
          </button>
          {pagarTodo && <PagarTodoBtn {...pagarTodo} />}
        </div>
      </div>

      {/* Modal de confirmación para Efectivo */}
      {confirmando && (
        <div className="modal-fondo" role="dialog" aria-modal="true" aria-labelledby="conf-pago">
          <div className="modal">
            <h2 id="conf-pago">Confirmar pago en efectivo</h2>
            <p>
              Cuota {numero}: <strong>{soles((totalC ?? 0) / 100)}</strong> por {ETIQUETA_MEDIO[medio]}.
            </p>
            <p className="sub" style={{ marginTop: 0 }}>
              {soles((montoC ?? 0) / 100)} a la deuda + {IGV_ETIQUETA} {soles(igvC / 100)}.
            </p>
            {vuelto !== null && (
              <p>
                Recibido: <strong>{soles((recibidoC ?? 0) / 100)}</strong> — Vuelto:{" "}
                <strong>{soles(vuelto)}</strong>.
              </p>
            )}
            <p className="sub" style={{ marginBottom: 0 }}>
              {aMora > 0 ? `${soles(aMora)} se aplican a la mora. ` : ""}
              {queda !== null && queda > 0
                ? `Quedará pendiente ${soles(queda)} de esta cuota.`
                : "La cuota quedará cancelada."}
            </p>
            <div className="acciones">
              <button className="btn" type="button" onClick={confirmarEfectivo} disabled={pending}>
                {pending ? "Registrando…" : "Sí, registrar"}
              </button>
              <button
                className="btn sec"
                type="button"
                onClick={() => setConfirmando(false)}
                disabled={pending}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal en vivo para Yape (QR) y Transferencia bancaria */}
      {intencion && (
        <div className="modal-fondo" role="dialog" aria-modal="true" aria-labelledby="cobro-digital">
          <div className="modal" style={{ maxWidth: 440 }}>
            <h2 id="cobro-digital">
              {intencion.medio === "yape" ? "Pagar cuota con Yape (QR)" : "Pagar cuota por transferencia"}
            </h2>

            <div
              style={{
                padding: "12px 14px",
                borderRadius: 8,
                border: "1px solid #d1d5db",
                marginBottom: 14,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
              }}
            >
              <div>
                <div className="sub" style={{ margin: 0 }}>
                  Monto exacto a pagar (cuota {numero})
                </div>
                <strong style={{ fontSize: 22 }}>S/ {intencion.totalCobrar}</strong>
                {intencion.igvMostrar && (
                  <div className="ayuda" style={{ margin: 0 }}>
                    Cuota S/ {intencion.montoMostrar} + {IGV_ETIQUETA} S/ {intencion.igvMostrar}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="btn sec"
                onClick={() => copiarTexto(intencion.totalCobrar, "monto")}
              >
                {copiado === "monto" ? "Copiado" : "Copiar monto"}
              </button>
            </div>

            {intencion.medio === "yape" && intencion.qrDataUrl && (
              <div style={{ textAlign: "center", marginBottom: 14 }}>
                <img
                  src={intencion.qrDataUrl}
                  alt="Código QR de Yape para pago de cuota"
                  width={230}
                  height={230}
                  style={{ display: "inline-block", borderRadius: 8, border: "1px solid #e5e7eb" }}
                />
                <p className="ayuda" style={{ marginTop: 6 }}>
                  Escanee desde Yape e ingrese exactamente <strong>S/ {intencion.totalCobrar}</strong> (IGV incluido).
                </p>
                {intencion.confirmacionAutomatica && (
                  <p className="ayuda" style={{ marginTop: 4 }}>
                    El pago se confirma solo en segundos, apenas llegue el aviso de Yape. No cierre esta ventana.
                  </p>
                )}
              </div>
            )}

            {intencion.medio === "yape" && intencion.flowUrl && (
              <div style={{ textAlign: "center", marginBottom: 14 }}>
                <a
                  className="btn"
                  href={intencion.flowUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ display: "inline-block" }}
                >
                  Abrir QR de pago (monto fijo)
                </a>
                <p className="ayuda" style={{ marginTop: 6 }}>
                  Se abre el QR de Yape con <strong>S/ {intencion.totalCobrar}</strong>
                  {intencion.igvMostrar ? " (IGV incluido)" : ""} ya cargado. El cliente solo
                  escanea y confirma.
                </p>
              </div>
            )}

            {intencion.medio === "transferencia" && (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "#f9fafb",
                  border: "1px solid #e5e7eb",
                  marginBottom: 14,
                }}
              >
                <div className="sub" style={{ margin: "0 0 4px" }}>
                  Datos de cuenta destino
                </div>
                <div style={{ fontWeight: 600, wordBreak: "break-word" }}>{intencion.cuentaBanco}</div>
                <button
                  type="button"
                  className="btn sec"
                  style={{ marginTop: 8 }}
                  onClick={() => copiarTexto(intencion.cuentaBanco, "cuenta")}
                >
                  {copiado === "cuenta" ? "Datos copiados" : "Copiar cuenta"}
                </button>
              </div>
            )}

            {estadoDigital === "PENDIENTE" && (
              <div className="aviso warn" role="status" style={{ marginBottom: 12 }}>
                {intencion.medio === "yape"
                  ? intencion.flowUrl
                    ? "Esperando el pago… Esta pantalla abrirá el comprobante apenas Flow confirme el abono."
                    : "Verifique el abono en Yape y confirme con el N.º de operación."
                  : "Esperando la transferencia… Pídale al cliente que reenvíe su constancia al correo de pagos del negocio. Esta pantalla abrirá el comprobante apenas el administrador la apruebe."}
              </div>
            )}

            {estadoDigital === "PAGADA" && (
              <div className="aviso" role="status" style={{ marginBottom: 12 }}>
                Pago confirmado. Abriendo comprobante…
              </div>
            )}

            {estadoDigital === "EXPIRADA" && (
              <div className="aviso err" role="alert" style={{ marginBottom: 12 }}>
                La orden de cobro expiró. Cierre este cuadro y genere una nueva.
              </div>
            )}

            {/* Respaldo manual. Las transferencias solo las aprueba a mano el administrador. */}
            {intencion.medio === "transferencia" && !apruebaTransferencia ? (
              <p className="ayuda" style={{ borderTop: "1px solid #e5e7eb", paddingTop: 10, marginTop: 10 }}>
                La constancia reenviada llega sola a «Transferencias». El administrador la compara con su
                banco y, al aprobarla, el pago queda registrado.
              </p>
            ) : (
            <div style={{ borderTop: "1px solid #e5e7eb", paddingTop: 10, marginTop: 10 }}>
              <button
                type="button"
                className="btn sec"
                style={{ width: "100%", marginBottom: mostrarManual ? 10 : 0 }}
                onClick={() => setMostrarManual((v) => !v)}
                disabled={pending || estadoDigital === "PAGADA"}
              >
                {mostrarManual
                  ? "Ocultar confirmación manual"
                  : "¿Ya pagó y no llega el aviso? Confirmar con N.º de operación"}
              </button>

              {mostrarManual && (
                <div className="campo" style={{ marginTop: 6 }}>
                  <label htmlFor="ref-manual">N.º de operación *</label>
                  <input
                    id="ref-manual"
                    value={referencia}
                    maxLength={30}
                    onChange={(e) => {
                      setReferencia(e.target.value);
                      setErrores((p) => ({ ...p, referencia: undefined }));
                    }}
                    className={errores.referencia ? "invalido" : ""}
                    placeholder="Ej. 01234567"
                    autoComplete="off"
                  />
                  {errores.referencia && <span className="error">{errores.referencia}</span>}
                  <label htmlFor="monto-banco" style={{ marginTop: 8 }}>
                    Monto recibido según {intencion.medio === "yape" ? "Yape" : "el banco"} (S/) *
                  </label>
                  <input
                    id="monto-banco"
                    inputMode="decimal"
                    value={montoBanco}
                    onChange={(e) => {
                      setMontoBanco(e.target.value);
                      setErrores((p) => ({ ...p, montoRecibido: undefined }));
                    }}
                    className={errores.montoRecibido ? "invalido" : ""}
                    aria-invalid={Boolean(errores.montoRecibido)}
                    placeholder="Escriba lo que ve en su cuenta"
                    autoComplete="off"
                  />
                  {errores.montoRecibido && <span className="error">{errores.montoRecibido}</span>}
                  <button
                    type="button"
                    className="btn"
                    style={{ marginTop: 8 }}
                    onClick={confirmarManualDigital}
                    disabled={pending}
                  >
                    {pending ? "Registrando…" : "Confirmar pago manualmente"}
                  </button>
                </div>
              )}
            </div>
            )}

            <div className="acciones" style={{ marginTop: 14 }}>
              <button
                className="btn sec"
                type="button"
                onClick={() => setIntencion(null)}
                disabled={pending || estadoDigital === "PAGADA"}
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}