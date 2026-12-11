"use server";

import { redirect } from "next/navigation";
import { usuarioActual } from "@/lib/session";
import { validarDni, validarRuc } from "@/lib/validators";
import { consultarDni, consultarRuc, type EmpresaSunat, type PersonaReniec } from "@/lib/apiperu";
import { consultarRepresentantes, type RepresentanteSunat } from "@/lib/jsonpe";

export type ConsultaDocumento =
  | { ok: true; tipo: "dni"; persona: PersonaReniec }
  | { ok: true; tipo: "ruc"; empresa: EmpresaSunat; representantes: RepresentanteSunat[]; avisoRepresentantes?: string }
  | { ok: false; mensaje: string };

/** Identifica a una persona (RENIEC) o empresa (SUNAT) con API Perú. Solo agentes (quienes registran clientes). */
export async function consultarDocumento(tipo: "dni" | "ruc", numero: string): Promise<ConsultaDocumento> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (user.rol !== "agente") return { ok: false, mensaje: "Solo el agente puede consultar documentos." };

  const n = String(numero ?? "").trim();
  if (tipo === "dni") {
    const e = validarDni(n);
    if (e) return { ok: false, mensaje: e };
    const r = await consultarDni(n);
    return r.ok ? { ok: true, tipo: "dni", persona: r.datos } : { ok: false, mensaje: r.mensaje };
  }
  if (tipo === "ruc") {
    const e = validarRuc(n);
    if (e) return { ok: false, mensaje: e };
    const r = await consultarRuc(n);
    if (!r.ok) return { ok: false, mensaje: r.mensaje };
    // Los representantes son un extra: si falla, el RUC igual se identifica.
    const reps = await consultarRepresentantes(n);
    return reps.ok
      ? { ok: true, tipo: "ruc", empresa: r.datos, representantes: reps.datos }
      : { ok: true, tipo: "ruc", empresa: r.datos, representantes: [], avisoRepresentantes: reps.mensaje };
  }
  return { ok: false, mensaje: "Tipo de documento no válido." };
}