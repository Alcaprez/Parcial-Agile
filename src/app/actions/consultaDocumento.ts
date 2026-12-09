"use server";

import { redirect } from "next/navigation";
import { usuarioActual } from "@/lib/session";
import { validarDni, validarRuc } from "@/lib/validators";
import { consultarDni, consultarRuc, type EmpresaSunat, type PersonaReniec } from "@/lib/apiperu";

export type ConsultaDocumento =
  | { ok: true; tipo: "dni"; persona: PersonaReniec }
  | { ok: true; tipo: "ruc"; empresa: EmpresaSunat }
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
    return r.ok ? { ok: true, tipo: "ruc", empresa: r.datos } : { ok: false, mensaje: r.mensaje };
  }
  return { ok: false, mensaje: "Tipo de documento no válido." };
}