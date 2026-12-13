# ALGARROBO — Gestión de préstamos

Sistema web para 4 agencias (Trujillo, Chiclayo, Piura, Tumbes). Next.js 16, React 19, TypeScript, PostgreSQL (`pg`), JWT en cookie httpOnly. Desplegado en Vercel con base de datos en Neon.

## Funcionalidad principal
- Registro de clientes (validación RENIEC / SUNAT), solicitudes y aprobación.
- Cronograma francés con tasa del 3 % mensual.
- Vista inicial por sucursal: préstamos del mes en curso más los morosos. Pagados, judiciales y de otras sucursales solo al buscar.
- Colores: rojo (moroso), amarillo (vence hoy), verde (vence esta semana), negro (pagado).
- Mora de 1 % diario simple sobre el saldo atrasado. Pagar toda la mora y parte del saldo la detiene hasta fin de mes.
- Pagos en efectivo, Yape (QR de monto fijo con Flow) y transferencia, con comprobante.

## Roles
`dueno` (ve todo), `administrador` (aprueba solicitudes de su sucursal) y `agente` (registra clientes y cobra).
Los usuarios iniciales se definen en `src/lib/db.ts` (`sembrarUsuarios`). Cambiar sus contraseñas antes de un uso real.

## Desarrollo
```
npm install
cp .env.example .env.local   # completar los valores
npm run dev
```
Las tablas y los usuarios iniciales se crean solos en la primera petición.

## Verificación
```
npx tsc --noEmit
npm test
npm run build
```

## Webhooks
Solo funcionan en la URL pública, no en `localhost`.
- `/api/webhooks/flow`: confirmación de pagos de Flow.
- `/api/webhooks/pagos?origen=gmail|notipagos`: conciliación de transferencias.
