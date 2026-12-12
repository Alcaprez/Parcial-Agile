import { crearOrdenFlow } from "./src/lib/flow";

async function main() {
  const r = await crearOrdenFlow({
    intencionId: 999999,
    monto: 5,
    descripcion: "Prueba de orden",
    email: "tu-correo@gmail.com",
  });
  console.log(`${r.url}?token=${r.token}`);
}
main().catch((e) => console.error("ERROR:", e.message));