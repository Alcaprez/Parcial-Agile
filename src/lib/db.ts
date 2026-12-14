import { Pool, type PoolClient, type QueryResultRow } from "pg";
import bcrypt from "bcryptjs";

const g = globalThis as unknown as {
  __pgPool?: Pool;
  __schemaReady?: Promise<void>;
};

function pool(): Pool {
  if (!g.__pgPool) {
    if (!process.env.DATABASE_URL) {
      throw new Error("Falta la variable de entorno DATABASE_URL");
    }
    const url = process.env.DATABASE_URL;
    // Neon exige TLS. Si la URL no lo indica, se activa para hosts *.neon.tech.
    const esNeon = /\.neon\.tech/i.test(url);
    const conSslEnUrl = /sslmode=/i.test(url);
    g.__pgPool = new Pool({
      connectionString: url,
      max: 5,
      // Neon suspende el cómputo cuando está inactivo: la primera conexión puede tardar.
      connectionTimeoutMillis: 20_000,
      idleTimeoutMillis: 30_000,
      ...(esNeon && !conSslEnUrl ? { ssl: { rejectUnauthorized: true } } : {}),
    });
    // Evita que una conexión inactiva cortada por Neon tumbe el proceso.
    g.__pgPool.on("error", (err) => console.error("pg pool:", err.message));
  }
  return g.__pgPool;
}

const SCHEMA = `
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE OR REPLACE FUNCTION siguiente_codigo_cliente() RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(727002);
  SELECT COALESCE(MAX(substr(codigo, 5)::integer), 0) + 1 INTO n FROM clientes;
  RETURN 'CLI-' || lpad(n::text, 4, '0');
END $$;

CREATE TABLE IF NOT EXISTS agencias (
  id      SERIAL PRIMARY KEY,
  nombre  TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS usuarios (
  id            SERIAL PRIMARY KEY,
  nombre        TEXT NOT NULL,
  usuario       TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  rol           TEXT NOT NULL CHECK (rol IN ('dueno','administrador','agente')),
  agencia_id    INTEGER REFERENCES agencias(id),
  activo        BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (rol = 'dueno' OR agencia_id IS NOT NULL)
);

CREATE SEQUENCE IF NOT EXISTS clientes_codigo_seq;
CREATE TABLE IF NOT EXISTS clientes (
  id             SERIAL PRIMARY KEY,
  codigo         TEXT NOT NULL UNIQUE
                 DEFAULT ('CLI-' || lpad(nextval('clientes_codigo_seq')::text, 4, '0')),
  tipo           TEXT NOT NULL CHECK (tipo IN ('persona','empresa')),
  nombres        TEXT,
  apellidos      TEXT,
  dni            TEXT UNIQUE,
  razon_social   TEXT,
  ruc            TEXT UNIQUE,
  rep_nombres    TEXT,
  rep_apellidos  TEXT,
  rep_dni        TEXT,
  telefono       TEXT NOT NULL,
  correo         TEXT NOT NULL,
  direccion      TEXT NOT NULL,
  agencia_id     INTEGER NOT NULL REFERENCES agencias(id),
  creado_por     INTEGER NOT NULL REFERENCES usuarios(id),
  creado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (tipo = 'persona' AND nombres IS NOT NULL AND apellidos IS NOT NULL AND dni IS NOT NULL)
    OR
    (tipo = 'empresa' AND razon_social IS NOT NULL AND ruc IS NOT NULL
       AND rep_nombres IS NOT NULL AND rep_apellidos IS NOT NULL AND rep_dni IS NOT NULL)
  )
);

CREATE SEQUENCE IF NOT EXISTS solicitudes_codigo_seq;
CREATE TABLE IF NOT EXISTS solicitudes (
  id           SERIAL PRIMARY KEY,
  codigo       TEXT NOT NULL UNIQUE
               DEFAULT ('SOL-' || lpad(nextval('solicitudes_codigo_seq')::text, 4, '0')),
  cliente_id   INTEGER NOT NULL REFERENCES clientes(id),
  agencia_id   INTEGER NOT NULL REFERENCES agencias(id),
  monto        NUMERIC(12,2) NOT NULL CHECK (monto > 0 AND monto <= 10000),
  plazo_meses  INTEGER NOT NULL CHECK (plazo_meses BETWEEN 1 AND 60),
  estado       TEXT NOT NULL DEFAULT 'Pendiente'
               CHECK (estado IN ('Pendiente','Aprobada','Rechazada')),
  telefono     TEXT NOT NULL,
  correo       TEXT NOT NULL,
  creado_por   INTEGER REFERENCES usuarios(id),
  creada_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_solicitudes_estado_agencia
  ON solicitudes (estado, agencia_id, creada_en);
  ALTER TABLE solicitudes
  ADD COLUMN IF NOT EXISTS finalidad      TEXT,
  ADD COLUMN IF NOT EXISTS observaciones  TEXT,
  ADD COLUMN IF NOT EXISTS decidido_por   INTEGER REFERENCES usuarios(id),
  ADD COLUMN IF NOT EXISTS decidido_en    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS motivo_rechazo TEXT;
  ALTER TABLE solicitudes
  ADD COLUMN IF NOT EXISTS tasa_mensual NUMERIC(7,6);

  CREATE TABLE IF NOT EXISTS cuotas (
  id            SERIAL PRIMARY KEY,
  solicitud_id  INTEGER NOT NULL REFERENCES solicitudes(id),
  numero        INTEGER NOT NULL,
  vencimiento   DATE NOT NULL,
  capital       NUMERIC(12,2) NOT NULL,
  interes       NUMERIC(12,2) NOT NULL,
  total         NUMERIC(12,2) NOT NULL,
  estado        TEXT NOT NULL DEFAULT 'Programada'
                CHECK (estado IN ('Programada','Próxima a vencer','Vencida pendiente de verificación')),
  UNIQUE (solicitud_id, numero)
);

CREATE TABLE IF NOT EXISTS clientes_modificaciones (
  id                SERIAL PRIMARY KEY,
  cliente_id        INTEGER NOT NULL REFERENCES clientes(id),
  usuario_id        INTEGER NOT NULL REFERENCES usuarios(id),
  telefono_anterior TEXT NOT NULL,
  correo_anterior   TEXT NOT NULL,
  telefono_nuevo    TEXT NOT NULL,
  correo_nuevo      TEXT NOT NULL,
  modificado_en     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Cobranza: pagos, comprobantes, mora y vía judicial ----------
DO $$
DECLARE c TEXT;
BEGIN
  -- Bases creadas antes de existir el pago: el CHECK de cuotas.estado no admitía 'Pagada'.
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'cuotas'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%Programada%'
     AND pg_get_constraintdef(oid) NOT LIKE '%Pagada%'
   LIMIT 1;
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE cuotas DROP CONSTRAINT %I', c);
    ALTER TABLE cuotas ADD CONSTRAINT cuotas_estado_check
      CHECK (estado IN ('Programada','Próxima a vencer','Vencida pendiente de verificación','Pagada'));
  END IF;
END $$;

ALTER TABLE cuotas ADD COLUMN IF NOT EXISTS pagada_en DATE;

ALTER TABLE solicitudes
  ADD COLUMN IF NOT EXISTS judicial_en  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS judicial_por INTEGER REFERENCES usuarios(id);
-- Fecha de registro del préstamo: libre (puede ser de hace años). El cronograma parte de ella y los
-- pagos no pueden ser anteriores. NULL en préstamos antiguos: se usa la fecha de aprobación.
-- judicial_por NULL con judicial_en = pasó solo a vía judicial (un año sin pagar).
ALTER TABLE solicitudes ADD COLUMN IF NOT EXISTS fecha_registro DATE;

CREATE SEQUENCE IF NOT EXISTS pagos_comprobante_seq;
CREATE TABLE IF NOT EXISTS pagos (
  id             SERIAL PRIMARY KEY,
  comprobante    TEXT NOT NULL UNIQUE
                 DEFAULT ('REC-' || lpad(nextval('pagos_comprobante_seq')::text, 6, '0')),
  cuota_id       INTEGER NOT NULL REFERENCES cuotas(id),
  solicitud_id   INTEGER NOT NULL REFERENCES solicitudes(id),
  agencia_id     INTEGER NOT NULL REFERENCES agencias(id),
  monto          NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  mora_aplicada  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (mora_aplicada >= 0),
  cuota_aplicada NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cuota_aplicada >= 0),
  medio          TEXT NOT NULL CHECK (medio IN ('efectivo','yape','transferencia')),
  referencia     TEXT,
  fecha_pago     DATE NOT NULL,
  pagado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
  registrado_por INTEGER NOT NULL REFERENCES usuarios(id),
  clave          TEXT UNIQUE,
  CHECK (monto = mora_aplicada + cuota_aplicada),
  CHECK (medio = 'efectivo' OR referencia IS NOT NULL)
);
-- Efectivo: lo que entregó el cliente en ventanilla (opcional); el vuelto es la diferencia con monto.
ALTER TABLE pagos ADD COLUMN IF NOT EXISTS efectivo_recibido NUMERIC(12,2);
-- IGV (18 %) cobrado aparte en cada pago. No se aplica a la deuda: el cliente pagó monto + igv.
ALTER TABLE pagos ADD COLUMN IF NOT EXISTS igv NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (igv >= 0);
-- Último envío del comprobante por correo (a qué dirección y cuándo).
ALTER TABLE pagos
  ADD COLUMN IF NOT EXISTS correo_enviado_a  TEXT,
  ADD COLUMN IF NOT EXISTS correo_enviado_en TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_pagos_cuota ON pagos (cuota_id);
CREATE INDEX IF NOT EXISTS idx_pagos_solicitud ON pagos (solicitud_id);
CREATE INDEX IF NOT EXISTS idx_cuotas_venc ON cuotas (vencimiento) WHERE estado <> 'Pagada';

ALTER TABLE clientes ALTER COLUMN codigo SET DEFAULT siguiente_codigo_cliente();
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS pass_version INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS ux_clientes_dni ON clientes (dni) WHERE dni IS NOT NULL;
  EXCEPTION WHEN unique_violation THEN
    RAISE WARNING 'Hay DNI duplicados en clientes: no se pudo crear ux_clientes_dni. Depure los datos.';
  END;
  BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS ux_clientes_ruc ON clientes (ruc) WHERE ruc IS NOT NULL;
  EXCEPTION WHEN unique_violation THEN
    RAISE WARNING 'Hay RUC duplicados en clientes: no se pudo crear ux_clientes_ruc. Depure los datos.';
  END;
END $$;

ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS estado TEXT NOT NULL DEFAULT 'En Orden'
  CHECK (estado IN ('En Orden','Moroso','Extrajudicial'));

CREATE OR REPLACE FUNCTION recalcular_estado_cliente(p_cliente_id INTEGER)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  hoy        DATE := (now() AT TIME ZONE 'America/Lima')::date;
  tiene_ext  BOOLEAN;
  tiene_mor  BOOLEAN;
  nuevo_est  TEXT;
BEGIN
  SELECT EXISTS (
    SELECT 1
      FROM cuotas cu
      JOIN solicitudes s ON s.id = cu.solicitud_id
     WHERE s.cliente_id    = p_cliente_id
       AND cu.vencimiento  < hoy
       AND cu.estado      <> 'Pagada'
       AND COALESCE(s.fecha_registro, (s.decidido_en AT TIME ZONE 'America/Lima')::date)
           < (hoy - INTERVAL '12 months')
  ) INTO tiene_ext;

  IF tiene_ext THEN
    nuevo_est := 'Extrajudicial';
  ELSE
    SELECT EXISTS (
      SELECT 1
        FROM cuotas cu
        JOIN solicitudes s ON s.id = cu.solicitud_id
       WHERE s.cliente_id   = p_cliente_id
         AND cu.vencimiento < hoy
         AND cu.estado     <> 'Pagada'
    ) INTO tiene_mor;

    nuevo_est := CASE WHEN tiene_mor THEN 'Moroso' ELSE 'En Orden' END;
  END IF;

  UPDATE clientes SET estado = nuevo_est WHERE id = p_cliente_id;
END $$;
CREATE TABLE IF NOT EXISTS intenciones_pago (
  id SERIAL PRIMARY KEY,
  cuota_id INTEGER NOT NULL REFERENCES cuotas(id),
  solicitud_id INTEGER NOT NULL REFERENCES solicitudes(id),
  agencia_id INTEGER NOT NULL REFERENCES agencias(id),
  creado_por INTEGER NOT NULL REFERENCES usuarios(id),
  medio TEXT NOT NULL CHECK (medio IN ('yape', 'transferencia')),
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  clave_idempotencia TEXT NOT NULL UNIQUE,
  estado TEXT NOT NULL DEFAULT 'PENDIENTE'
    CHECK (estado IN ('PENDIENTE', 'PAGADA', 'EXPIRADA', 'CANCELADA')),
  pago_id INTEGER REFERENCES pagos(id),
  referencia_recibida TEXT,
  expira_en TIMESTAMPTZ NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- IGV (18 %) que se suma al cobro (Yape, transferencia, Flow). El pago aplica a la deuda solo el monto.
ALTER TABLE intenciones_pago ADD COLUMN IF NOT EXISTS igv NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (igv >= 0);

-- Cierre de caja diario: lo que contó quien cobró en efectivo frente a lo que registró.
CREATE TABLE IF NOT EXISTS cierres_caja (
  id           SERIAL PRIMARY KEY,
  usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
  agencia_id   INTEGER NOT NULL REFERENCES agencias(id),
  fecha        DATE NOT NULL,
  cobros       INTEGER NOT NULL CHECK (cobros >= 0),
  esperado     NUMERIC(12,2) NOT NULL CHECK (esperado >= 0),
  contado      NUMERIC(12,2) NOT NULL CHECK (contado >= 0),
  observacion  TEXT,
  cerrado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  revisado_por INTEGER REFERENCES usuarios(id),
  revisado_en  TIMESTAMPTZ,
  UNIQUE (usuario_id, fecha)
);
CREATE INDEX IF NOT EXISTS idx_cierres_agencia_fecha ON cierres_caja (agencia_id, fecha);

-- Cada Yape avisado por NotiPagos, coincida o no con un cobro: ninguno se pierde.
-- APLICADO = se registró como pago; SIN_ASIGNAR = espera que el administrador lo aplique;
-- DESCARTADO = no era pago de un préstamo. "exceso" es lo que llegó de más y hay que devolver.
CREATE TABLE IF NOT EXISTS avisos_yape (
  id           SERIAL PRIMARY KEY,
  referencia   TEXT NOT NULL UNIQUE,
  monto        NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  remitente    TEXT,
  fecha_pago   TIMESTAMPTZ,
  recibido_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
  estado       TEXT NOT NULL DEFAULT 'SIN_ASIGNAR'
               CHECK (estado IN ('APLICADO','SIN_ASIGNAR','DESCARTADO')),
  motivo       TEXT,
  pago_id      INTEGER REFERENCES pagos(id),
  exceso       NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (exceso >= 0),
  resuelto_por INTEGER REFERENCES usuarios(id),
  resuelto_en  TIMESTAMPTZ,
  devuelto_por INTEGER REFERENCES usuarios(id),
  devuelto_en  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_avisos_yape_estado ON avisos_yape (estado, recibido_en);
CREATE INDEX IF NOT EXISTS idx_avisos_yape_pago ON avisos_yape (pago_id);
-- Devolución del exceso en tres pasos: el cajero que cobró la solicita (con el medio),
-- el administrador de la sucursal o el dueño la aprueba (o la rechaza con motivo y vuelve a
-- quedar por solicitar), y el mismo cajero devuelve el dinero y la registra. Si fue en efectivo,
-- salió de su caja el día devuelto_fecha.
ALTER TABLE avisos_yape
  ADD COLUMN IF NOT EXISTS solicitado_por      INTEGER REFERENCES usuarios(id),
  ADD COLUMN IF NOT EXISTS solicitado_en       TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS solicitado_medio    TEXT CHECK (solicitado_medio IN ('yape','transferencia','efectivo')),
  ADD COLUMN IF NOT EXISTS solicitado_nota     TEXT,
  ADD COLUMN IF NOT EXISTS aprobado_por        INTEGER REFERENCES usuarios(id),
  ADD COLUMN IF NOT EXISTS aprobado_en         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rechazo_motivo      TEXT,
  ADD COLUMN IF NOT EXISTS rechazado_por       INTEGER REFERENCES usuarios(id),
  ADD COLUMN IF NOT EXISTS rechazado_en        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS devuelto_medio      TEXT CHECK (devuelto_medio IN ('yape','transferencia','efectivo')),
  ADD COLUMN IF NOT EXISTS devuelto_referencia TEXT,
  ADD COLUMN IF NOT EXISTS devuelto_fecha      DATE;
-- Constancias de transferencia que el cliente reenvía al correo del negocio. No son pagos: una
-- constancia reenviada se puede falsificar, así que el administrador la compara con su banco y recién
-- al aprobarla se registra el pago. POR_VERIFICAR → APROBADA (con pago) o RECHAZADA (con motivo).
CREATE TABLE IF NOT EXISTS constancias_transferencia (
  id            SERIAL PRIMARY KEY,
  referencia    TEXT NOT NULL UNIQUE,
  monto         NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  banco         TEXT,
  fecha_texto   TEXT,
  reenviada_por TEXT,
  recibida_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  estado        TEXT NOT NULL DEFAULT 'POR_VERIFICAR' CHECK (estado IN ('POR_VERIFICAR','APROBADA','RECHAZADA')),
  intencion_id  INTEGER REFERENCES intenciones_pago(id),
  pago_id       INTEGER REFERENCES pagos(id),
  motivo        TEXT,
  resuelta_por  INTEGER REFERENCES usuarios(id),
  resuelta_en   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_constancias_estado ON constancias_transferencia (estado, recibida_en);
CREATE INDEX IF NOT EXISTS idx_avisos_yape_devuelto_caja ON avisos_yape (devuelto_por, devuelto_fecha)
  WHERE devuelto_medio = 'efectivo';

CREATE INDEX IF NOT EXISTS idx_intenciones_pendientes
  ON intenciones_pago (estado, medio, monto, expira_en);
`;

const AGENCIAS = ["Trujillo", "Chiclayo", "Piura", "Tumbes"];

const ABREV: Record<string, string> = { Trujillo: "Tru", Chiclayo: "Chi", Piura: "Piu", Tumbes: "Tum" };
const PASS_VERSION = 2;

function usuariosSemilla() {
  const lista: { nombre: string; usuario: string; rol: string; agencia: string | null; pass: string }[] = [
    { nombre: "Dueño del negocio", usuario: "dueno", rol: "dueno", agencia: null, pass: "Dueno@Alg26" },
  ];
  for (const ag of AGENCIAS) {
    const slug = ag.toLowerCase();
    lista.push(
      { nombre: `Administrador ${ag}`, usuario: `admin.${slug}`, rol: "administrador", agencia: ag, pass: `Admin${ABREV[ag]}@Alg26` },
      { nombre: `Agente ${ag}`, usuario: `agente.${slug}`, rol: "agente", agencia: ag, pass: `Agente${ABREV[ag]}@Alg26` },
    );
  }
  return lista;
}

async function sembrarUsuarios(p: PoolClient) {
  const vacia = (await p.query("SELECT 1 FROM usuarios LIMIT 1")).rows.length === 0;
  for (const u of usuariosSemilla()) {
    if (vacia) {
      await p.query(
        `INSERT INTO usuarios (nombre, usuario, password_hash, rol, agencia_id, pass_version)
         VALUES ($1, $2, $3, $4, (SELECT id FROM agencias WHERE nombre = $5), $6)`,
        [u.nombre, u.usuario, await bcrypt.hash(u.pass, 10), u.rol, u.agencia, PASS_VERSION],
      );
    } else {
      const ex = await p.query("SELECT 1 FROM usuarios WHERE usuario = $1 AND pass_version < $2", [u.usuario, PASS_VERSION]);
      if (ex.rows.length > 0) {
        await p.query("UPDATE usuarios SET password_hash = $2, pass_version = $3 WHERE usuario = $1", [
          u.usuario,
          await bcrypt.hash(u.pass, 10),
          PASS_VERSION,
        ]);
      }
    }
  }
}

async function seed(p: PoolClient) {
  for (const nombre of AGENCIAS) {
    await p.query(
      "INSERT INTO agencias (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING",
      [nombre],
    );
  }
  await sembrarUsuarios(p);
  if (process.env.SEED_DEMO === "true") {
    const c = await p.query("SELECT 1 FROM clientes LIMIT 1");
    if (c.rows.length === 0) await seedDemo(p);
  }
}

async function seedDemo(p: PoolClient) {
  const ag = async (n: string) =>
    (await p.query("SELECT id FROM agencias WHERE nombre=$1", [n])).rows[0].id as number;
  const us = async (u: string) =>
    (await p.query("SELECT id FROM usuarios WHERE usuario=$1", [u])).rows[0].id as number;

  const trujillo = await ag("Trujillo");
  const piura = await ag("Piura");
  const chiclayo = await ag("Chiclayo");
  const uTru = await us("agente.trujillo");
  const uPiu = await us("agente.piura");
  const uChi = await us("agente.chiclayo");

  const personas: [string, string, string, string, string, string, number, number][] = [
    ["CARLOS ALBERTO", "QUISPE MAMANI", "45871236", "987654321", "carlos.quispe@correo.com", "Av. España 1020, Trujillo", trujillo, uTru],
    ["MARÍA ELENA", "ROJAS VILLANUEVA", "40125879", "976543210", "maria.rojas@correo.com", "Jr. Lima 345, Piura", piura, uPiu],
    ["JOSÉ LUIS", "ACUÑA TORRES", "32658741", "965432109", "jose.acuna@correo.com", "Calle Los Pinos 78, Chiclayo", chiclayo, uChi],
  ];
  const ids: number[] = [];
  for (const [n, a, dni, tel, mail, dir, agId, uId] of personas) {
    const r = await p.query(
      `INSERT INTO clientes (tipo,nombres,apellidos,dni,telefono,correo,direccion,agencia_id,creado_por)
       VALUES ('persona',$1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [n, a, dni, tel, mail, dir, agId, uId],
    );
    ids.push(r.rows[0].id);
  }
  const e = await p.query(
    `INSERT INTO clientes (tipo,razon_social,ruc,rep_nombres,rep_apellidos,rep_dni,telefono,correo,direccion,agencia_id,creado_por)
     VALUES ('empresa','COMERCIAL EL NORTE S.A.C.','20100070970','LUIS FERNANDO','PAREDES CRUZ','18123456','944556677','contacto@elnorte.pe','Av. Larco 500, Trujillo',$1,$2) RETURNING id`,
    [trujillo, uTru],
  );
  ids.push(e.rows[0].id);

  const sol: [number, number, number, number, string, string, number][] = [
    [ids[0], trujillo, 3000, 12, "987654321", "carlos.quispe@correo.com", uTru],
    [ids[3], trujillo, 8000, 24, "944556677", "contacto@elnorte.pe", uTru],
    [ids[1], piura, 1500, 6, "976543210", "maria.rojas@correo.com", uPiu],
    [ids[2], chiclayo, 5000, 18, "965432109", "jose.acuna@correo.com", uChi],
    [ids[0], trujillo, 1000, 3, "987000111", "quispe.nuevo@correo.com", uTru],
  ];
  let i = 0;
  for (const [cid, agId, monto, plazo, tel, mail, uId] of sol) {
    await p.query(
      `INSERT INTO solicitudes (cliente_id,agencia_id,monto,plazo_meses,telefono,correo,creado_por,creada_en)
       VALUES ($1,$2,$3,$4,$5,$6,$7, now() - ($8 || ' hours')::interval)`,
      [cid, agId, monto, plazo, tel, mail, uId, String((sol.length - i) * 5)],
    );
    i++;
  }
}

async function initSchema() {
  const p = pool();
  const client = await p.connect();
  try {
    // Bloqueo a nivel de transacción: también funciona con el pooler de Neon (PgBouncer),
    // donde los bloqueos de sesión (pg_advisory_lock) no son confiables.
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(727001)");
    await client.query(SCHEMA);
    await seed(client);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function ensureSchema(): Promise<void> {
  if (!g.__schemaReady) {
    g.__schemaReady = initSchema().catch((err) => {
      g.__schemaReady = undefined;
      throw err;
    });
  }
  return g.__schemaReady;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<T[]> {
  await ensureSchema();
  const r = await pool().query<T>(text, params);
  return r.rows;
}

type Q = <R extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
) => Promise<R[]>;

export async function withTransaction<T>(fn: (q: Q) => Promise<T>): Promise<T> {
  await ensureSchema();
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const q: Q = async (text, params) => (await client.query(text, params)).rows as never;
    const out = await fn(q);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}