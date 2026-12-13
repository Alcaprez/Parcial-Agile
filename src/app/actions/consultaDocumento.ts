"use server";

import { redirect } from "next/navigation";
import { usuarioActual } from "@/lib/session";
import { validarDni, validarRuc } from "@/lib/validators";
import { consultarDni, consultarRuc, type EmpresaSunat, type PersonaReniec } from "@/lib/apiperu";
import { consultarRepresentantes, type RepresentanteSunat } from "@/lib/jsonpe";
import { buscarPorDocumento } from "@/lib/clientes";
import type { ClienteExistente } from "@/app/actions/clientes";

export type ConsultaDocumento =
  | { ok: true; tipo: "dni"; persona: PersonaReniec; existente?: ClienteExistente }
  | { ok: true; tipo: "ruc"; empresa: EmpresaSunat; representantes: RepresentanteSunat[]; avisoRepresentantes?: string; existente?: ClienteExistente }
  | { ok: false; mensaje: string };

/** Si ese documento ya es un cliente registrado. Un fallo aquí no impide la consulta: al registrar se vuelve a validar. */
async function yaRegistrado(tipo: "dni" | "ruc", numero: string, verificar: boolean) {
  if (!verificar) return undefined;
  try {
    return (await buscarPorDocumento(tipo, numero)) ?? undefined;
  } catch (err) {
    console.error("buscar cliente existente:", err);
    return undefined;
  }
}

/**
 * Identifica a una persona (RENIEC) o empresa (SUNAT) con API Perú. Solo agentes (quienes registran clientes).
 * `verificarExistente`: avisa si el documento ya es un cliente (no aplica al DNI del representante).
 */
export async function consultarDocumento(
  tipo: "dni" | "ruc",
  numero: string,
  verificarExistente = false,
): Promise<ConsultaDocumento> {
  const user = await usuarioActual();
  if (!user) redirect("/login");
  if (user.rol !== "agente") return { ok: false, mensaje: "Solo el agente puede consultar documentos." };

  const n = String(numero ?? "").trim();
  if (tipo === "dni") {
    const e = validarDni(n);
    if (e) return { ok: false, mensaje: e };
    const r = await consultarDni(n);
    if (!r.ok) return { ok: false, mensaje: r.mensaje };
    return { ok: true, tipo: "dni", persona: r.datos, existente: await yaRegistrado("dni", n, verificarExistente) };
  }
  if (tipo === "ruc") {
    const e = validarRuc(n);
    if (e) return { ok: false, mensaje: e };
    const r = await consultarRuc(n);
    if (!r.ok) return { ok: false, mensaje: r.mensaje };
    // Los representantes son un extra: si falla, el RUC igual se identifica.
    const reps = await consultarRepresentantes(n);
    const existente = await yaRegistrado("ruc", n, verificarExistente);
    return reps.ok
      ? { ok: true, tipo: "ruc", empresa: r.datos, representantes: reps.datos, existente }
      : { ok: true, tipo: "ruc", empresa: r.datos, representantes: [], avisoRepresentantes: reps.mensaje, existente };
  }
  return { ok: false, mensaje: "Tipo de documento no válido." };
}