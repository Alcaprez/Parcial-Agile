import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";

async function sesionValida(request: NextRequest): Promise<boolean> {
  const token = request.cookies.get("sesion")?.value;
  const s = process.env.JWT_SECRET;
  if (!token || !s) return false;
  try {
    await jwtVerify(token, new TextEncoder().encode(s));
    return true;
  } catch {
    return false;
  }
}

// Comprobación optimista de la cookie. La verificación real del usuario
// (activo, rol, agencia) se hace en cada página con usuarioActual().
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // El webhook externo no trae cookie de sesión; se valida por firma/token en su Route Handler
  // Flow: la notificación (webhook) y el retorno del pagador llegan desde fuera, sin cookie de sesión.
  if (
    pathname === "/api/webhooks/pagos" ||
    pathname === "/api/webhooks/flow" ||
    pathname === "/api/flow/retorno"
  ) {
    return NextResponse.next();
  }

  const valida = await sesionValida(request);

  if (pathname === "/login") {
    if (valida) return NextResponse.redirect(new URL("/", request.url));
    return NextResponse.next();
  }
  if (!valida) {
    // Opcional: si es una ruta /api/ protegida (como el polling), devolver 401 JSON en vez de redirigir a HTML
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico)$).*)"],
};