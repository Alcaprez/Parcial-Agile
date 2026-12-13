"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { registrarCliente, type ClienteExistente } from "@/app/actions/clientes";
import { consultarDocumento } from "@/app/actions/consultaDocumento";
import type { RepresentanteSunat } from "@/lib/jsonpe";
import {
  clienteVacio,
  validarCliente,
  validarDni,
  validarRuc,
  type ClienteInput,
  type Errores,
} from "@/lib/validators";

type Campo = {
  name: keyof ClienteInput;
  label: string;
  ayuda?: string;
  max?: number;
  inputMode?: "numeric" | "tel" | "email" | "text";
  type?: string;
};

const SOLO_DIGITOS: (keyof ClienteInput)[] = ["dni", "ruc", "telefono", "repDni"];
// Campos de documento que se pueden verificar con API Perú (RENIEC / SUNAT).
const CONSULTABLES: (keyof ClienteInput)[] = ["dni", "ruc", "repDni"];
// Largo del documento: el botón Consultar se habilita al completarlo.
const LARGO_DOC: Partial<Record<keyof ClienteInput, number>> = { dni: 8, repDni: 8, ruc: 11 };
// Campo -> documento que lo llena y bloquea al identificarse en RENIEC/SUNAT.
const DEPENDE_DE: Partial<Record<keyof ClienteInput, keyof ClienteInput>> = {
  dni: "dni", nombres: "dni", apellidos: "dni",
  ruc: "ruc", razonSocial: "ruc",
  repDni: "repDni", repNombres: "repDni", repApellidos: "repDni",
};

export default function ClienteForm() {
  const [v, setV] = useState<ClienteInput>(clienteVacio);
  const [errores, setErrores] = useState<Errores>({});
  const [existente, setExistente] = useState<ClienteExistente | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [pending, start] = useTransition();
  const [consultando, setConsultando] = useState<keyof ClienteInput | null>(null);
  const [consulta, setConsulta] = useState<{ ok: boolean; texto: string } | null>(null);
  const [representantes, setRepresentantes] = useState<RepresentanteSunat[]>([]);
  const [avisoRep, setAvisoRep] = useState<string | null>(null);
  // Documentos identificados en RENIEC/SUNAT: sus datos quedan bloqueados.
  const [identificado, setIdentificado] = useState<Partial<Record<keyof ClienteInput, boolean>>>({});
  // Último número consultado por campo (evita consultas repetidas y respuestas viejas).
  const ultimaConsulta = useRef<Partial<Record<keyof ClienteInput, string>>>({});

  const bloqueado = (name: keyof ClienteInput) => {
    const doc = DEPENDE_DE[name];
    return doc ? Boolean(identificado[doc]) : false;
  };

  function cambiarDocumento(campo: keyof ClienteInput) {
    ultimaConsulta.current[campo] = undefined;
    setConsulta(null);
    setExistente(null);
    setMensaje(null);
    if (campo === "dni") {
      setIdentificado((p) => ({ ...p, dni: false }));
      setV((p) => ({ ...p, dni: "", nombres: "", apellidos: "" }));
      setErrores((p) => ({ ...p, dni: "", nombres: "", apellidos: "" }));
    } else if (campo === "ruc") {
      ultimaConsulta.current.repDni = undefined;
      setIdentificado((p) => ({ ...p, ruc: false, repDni: false }));
      setV((p) => ({ ...p, ruc: "", razonSocial: "", repDni: "", repNombres: "", repApellidos: "" }));
      setErrores((p) => ({ ...p, ruc: "", razonSocial: "", repDni: "", repNombres: "", repApellidos: "" }));
      setRepresentantes([]);
      setAvisoRep(null);
    } else {
      setIdentificado((p) => ({ ...p, repDni: false }));
      setV((p) => ({ ...p, repDni: "", repNombres: "", repApellidos: "" }));
      setErrores((p) => ({ ...p, repDni: "", repNombres: "", repApellidos: "" }));
    }
  }

  function elegirRepresentante(r: RepresentanteSunat) {
    if (r.tipoDocumento === "DNI" && r.documentoCompleto) {
      ultimaConsulta.current.repDni = undefined;
      setIdentificado((p) => ({ ...p, repDni: false }));
      setV((prev) => ({ ...prev, repDni: r.numeroDocumento, repNombres: "", repApellidos: "" }));
      consultar("repDni", r.numeroDocumento); // RENIEC llena nombres y apellidos
    } else {
      ultimaConsulta.current.repDni = undefined;
      setIdentificado((p) => ({ ...p, repDni: false }));
      setV((prev) => ({ ...prev, repDni: "", repNombres: "", repApellidos: "" }));
      setConsulta({
        ok: false,
        texto: `SUNAT no entrega el documento completo de ${r.nombre} (${r.numeroDocumento || "sin documento"}). Escriba su DNI completo y pulse «Consultar RENIEC».`,
      });
    }
  }

  function consultar(campo: keyof ClienteInput, numeroForzado?: string) {
    const numero = numeroForzado ?? v[campo];
    const err = campo === "ruc" ? validarRuc(numero) : validarDni(numero);
    if (err) {
      setErrores((prev) => ({ ...prev, [campo]: err }));
      return;
    }
    setConsulta(null);
    if (campo !== "repDni") setExistente(null);
    setConsultando(campo);
    ultimaConsulta.current[campo] = numero;
    consultarDocumento(campo === "ruc" ? "ruc" : "dni", numero, campo !== "repDni")
      .then((r) => {
        if (ultimaConsulta.current[campo] !== numero) return; // el número cambió mientras consultaba
        if (!r.ok) {
          ultimaConsulta.current[campo] = undefined; // permite reintentar
          setConsulta({ ok: false, texto: r.mensaje });
          return;
        }
        if (campo !== "repDni") setExistente(r.existente ?? null);
        if (r.tipo === "dni") {
          const p = r.persona;
          setV((prev) =>
            campo === "dni"
              ? { ...prev, nombres: p.nombres, apellidos: p.apellidos }
              : { ...prev, repNombres: p.nombres, repApellidos: p.apellidos },
          );
          setErrores((prev) =>
            campo === "dni"
              ? { ...prev, dni: "", nombres: "", apellidos: "" }
              : { ...prev, repDni: "", repNombres: "", repApellidos: "" },
          );
          if (p.nombres && p.apellidos) setIdentificado((prev) => ({ ...prev, [campo]: true }));
          setConsulta({ ok: true, texto: `Identificado en RENIEC: ${p.apellidos}, ${p.nombres}.` });
        } else {
          const e = r.empresa;
          setRepresentantes(r.representantes);
          setAvisoRep(r.avisoRepresentantes ?? null);
          setV((prev) => ({
            ...prev,
            razonSocial: e.razonSocial,
            direccion: prev.direccion.trim() ? prev.direccion : e.direccion,
          }));
          setErrores((prev) => ({ ...prev, ruc: "", razonSocial: "" }));
          if (e.razonSocial) setIdentificado((prev) => ({ ...prev, ruc: true }));
          const aviso =
            e.estado && e.estado !== "ACTIVO"
              ? ` Atención: el RUC figura como ${e.estado}${e.condicion ? ` / ${e.condicion}` : ""}.`
              : e.condicion && e.condicion !== "HABIDO"
              ? ` Atención: condición ${e.condicion}.`
              : "";
          setConsulta({
            ok: !aviso,
            texto: `Identificado en SUNAT: ${e.razonSocial} (${e.estado || "—"} / ${e.condicion || "—"}).${aviso}`,
          });
          // Un solo representante en SUNAT: se elige solo (con varios, el agente elige).
          if (r.representantes.length === 1) elegirRepresentante(r.representantes[0]);
        }
      })
      .catch(() => {
        ultimaConsulta.current[campo] = undefined;
        setConsulta({ ok: false, texto: "No se pudo realizar la consulta. Ingrese los datos manualmente." });
      })
      .finally(() => setConsultando(null));
  }

  function cambiar(name: keyof ClienteInput, valor: string) {
    const limpio = SOLO_DIGITOS.includes(name) ? valor.replace(/\D/g, "") : valor;
    setV((prev) => ({ ...prev, [name]: limpio }));
    if (errores[name]) setErrores((prev) => ({ ...prev, [name]: "" }));
    setExistente(null);
    setMensaje(null);
    if (CONSULTABLES.includes(name)) setConsulta(null);
    if (name === "ruc") {
      setRepresentantes([]);
      setAvisoRep(null);
    }
    if (LARGO_DOC[name]) ultimaConsulta.current[name] = undefined;
  }

  function alEnviar(e: React.FormEvent) {
    e.preventDefault();
    setMensaje(null);
    setExistente(null);
    const errs = validarCliente(v);
    setErrores(errs);
    if (Object.keys(errs).length > 0) return;
    setConfirmando(true);
  }

  function confirmar() {
    start(async () => {
      const r = await registrarCliente(v);
      // Si hubo éxito, la acción redirige al detalle del cliente.
      if (r && !r.ok) {
        setConfirmando(false);
        if (r.errores) setErrores(r.errores);
        if (r.existente) setExistente(r.existente);
        if (r.mensaje) setMensaje(r.mensaje);
      }
    });
  }

  const esPersona = v.tipo === "persona";

  const campos: Campo[] = esPersona
    ? [
        { name: "nombres", label: "Nombres", max: 60 },
        { name: "apellidos", label: "Apellidos", max: 60 },
        { name: "dni", label: "DNI", max: 8, inputMode: "numeric", ayuda: "8 dígitos. Luego pulse Consultar" },
      ]
    : [
        { name: "razonSocial", label: "Razón social", max: 120 },
        { name: "ruc", label: "RUC", max: 11, inputMode: "numeric", ayuda: "11 dígitos. Luego pulse Consultar" },
      ];

  const contacto: Campo[] = [
    { name: "telefono", label: "Teléfono", max: 9, inputMode: "tel", ayuda: "9 dígitos, empieza con 9" },
    { name: "correo", label: "Correo electrónico", max: 120, inputMode: "email", type: "email" },
    { name: "direccion", label: "Dirección", max: 160 },
  ];

  const representante: Campo[] = [
    { name: "repNombres", label: "Nombres del representante", max: 60 },
    { name: "repApellidos", label: "Apellidos del representante", max: 60 },
    { name: "repDni", label: "DNI del representante", max: 8, inputMode: "numeric", ayuda: "8 dígitos. Luego pulse Consultar" },
  ];

  const pintar = (c: Campo) => (
    <div className="campo" key={c.name}>
      <label htmlFor={c.name}>{c.label} *</label>
      <input
        id={c.name}
        name={c.name}
        type={c.type ?? "text"}
        inputMode={c.inputMode}
        maxLength={c.max}
        value={v[c.name]}
        onChange={(e) => cambiar(c.name, e.target.value)}
        className={errores[c.name] ? "invalido" : ""}
        readOnly={bloqueado(c.name)}
        style={bloqueado(c.name) ? { background: "#f1f1f1", color: "#444" } : undefined}
        aria-invalid={Boolean(errores[c.name])}
        aria-describedby={errores[c.name] ? `${c.name}-err` : undefined}
        autoComplete="off"
      />
      {CONSULTABLES.includes(c.name) &&
        (identificado[c.name] ? (
          // Representante único de SUNAT: solo se cambia cambiando el RUC.
          c.name === "repDni" && representantes.length === 1 ? null : (
          <button
            type="button"
            className="btn sec"
            style={{ alignSelf: "flex-start", padding: "6px 12px", fontSize: 13 }}
            onClick={() => cambiarDocumento(c.name)}
          >
            Cambiar documento
          </button>
          )
        ) : (
          <button
            type="button"
            className="btn sec"
            style={{ alignSelf: "flex-start", padding: "6px 12px", fontSize: 13 }}
            onClick={() => consultar(c.name)}
            disabled={consultando !== null || v[c.name].length !== LARGO_DOC[c.name]}
          >
            {consultando === c.name ? "Consultando…" : c.name === "ruc" ? "Consultar SUNAT" : "Consultar RENIEC"}
          </button>
        ))}
      {errores[c.name] ? (
        <span className="error" id={`${c.name}-err`}>
          {errores[c.name]}
        </span>
      ) : (
        c.ayuda && <span className="ayuda">{c.ayuda}</span>
      )}
    </div>
  );

  return (
    <form onSubmit={alEnviar} noValidate>
      {mensaje && (
        <div className="aviso err" role="alert">
          {mensaje}
        </div>
      )}

      {consulta && (
        <div className={`aviso ${consulta.ok ? "ok" : "warn"}`} role="status">
          {consulta.texto}
        </div>
      )}

      {existente && (
        <div className="aviso warn" role="alert">
          <strong>
            Ya existe un cliente registrado con este {existente.tipo === "persona" ? "DNI" : "RUC"}.
          </strong>{" "}
          No se permite registrarlo de nuevo.
          <dl className="detalle" style={{ marginTop: 10 }}>
            <div>
              <dt>Código</dt>
              <dd>{existente.codigo}</dd>
            </div>
            <div>
              <dt>{existente.tipo === "persona" ? "Cliente" : "Razón social"}</dt>
              <dd>{existente.nombre}</dd>
            </div>
            <div>
              <dt>{existente.tipo === "persona" ? "DNI" : "RUC"}</dt>
              <dd>{existente.documento}</dd>
            </div>
          </dl>
          <div className="acciones">
            <Link className="btn sec" href={`/clientes/${existente.id}`}>
              Ver cliente existente
            </Link>
          </div>
        </div>
      )}

      <div className="panel">
        <div className="campo" style={{ maxWidth: 280, marginBottom: 16 }}>
          <label htmlFor="tipo">Tipo de cliente *</label>
          <select
            id="tipo"
            value={v.tipo}
            onChange={(e) => {
              setErrores({});
              setExistente(null);
              setConsulta(null);
              setIdentificado({});
              ultimaConsulta.current = {};
              setV((p) => ({ ...p, tipo: e.target.value === "empresa" ? "empresa" : "persona" }));
            }}
          >
            <option value="persona">Persona natural</option>
            <option value="empresa">Empresa</option>
          </select>
        </div>
        <div className="grid">
          {campos.map(pintar)}
          {contacto.map(pintar)}
        </div>
      </div>

      {!esPersona && (
        <div className="panel">
          <h2 style={{ fontSize: 16, margin: "0 0 12px" }}>Representante legal</h2>
          {representantes.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div className="ayuda" style={{ marginBottom: 8 }}>
                Representantes registrados en SUNAT. Elija quién firma el préstamo:
              </div>
              {representantes.map((r, i) => (
                <div
                  key={`${r.numeroDocumento}-${i}`}
                  style={{ display: "flex", gap: 12, alignItems: "center", padding: "6px 0", flexWrap: "wrap" }}
                >
                  <span style={{ flex: 1, minWidth: 220 }}>
                    <strong>{r.nombre}</strong> · {r.cargo || "—"} · {r.tipoDocumento} {r.numeroDocumento}
                  </span>
                  <button type="button" className="btn sec" style={{ padding: "6px 12px", fontSize: 13 }} onClick={() => elegirRepresentante(r)}>
                    Usar
                  </button>
                </div>
              ))}
            </div>
          )}
          {avisoRep && <div className="aviso warn" role="status" style={{ marginBottom: 12 }}>{avisoRep}</div>}
          <div className="grid">{representante.map(pintar)}</div>
        </div>
      )}

      {Object.values(errores).some(Boolean) && (
        <div className="aviso err" role="alert">
          Revise los campos marcados. No se puede registrar hasta corregirlos.
        </div>
      )}

      <div className="acciones">
        <button className="btn" type="submit" disabled={pending || existente !== null}>
          Registrar
        </button>
        <Link className="btn sec" href="/clientes">
          Volver a la lista
        </Link>
      </div>

      {confirmando && (
        <div className="modal-fondo" role="dialog" aria-modal="true" aria-labelledby="conf-titulo">
          <div className="modal">
            <h2 id="conf-titulo">Confirmar registro</h2>
            <p>¿Está seguro de haber llenado todo correctamente?</p>
            <p className="sub" style={{ marginBottom: 0 }}>
              Después de registrar, solo podrá modificar el teléfono y el correo.
            </p>
            <div className="acciones">
              <button className="btn" type="button" onClick={confirmar} disabled={pending}>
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
    </form>
  );
}