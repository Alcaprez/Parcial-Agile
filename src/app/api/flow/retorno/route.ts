function volverAlaAplicacion(request: Request) {
  return Response.redirect(new URL("/", request.url), 303);
}

export function GET(request: Request) {
  return volverAlaAplicacion(request);
}

export function POST(request: Request) {
  return volverAlaAplicacion(request);
}
