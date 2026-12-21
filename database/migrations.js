const { db } = require("./config");
const syslog = require("../utils/syslog.util");
const { describe } = require("../utils/device.util");

// `db.sync({ alter: false })` never adds columns to an existing table, so any
// column introduced after a table already shipped goes here. Each entry is
// idempotent — ADD COLUMN IF NOT EXISTS — and runs on every boot.
const COLUMNS = [
  // Metricas y datos de emision incorporados al pasar el catalogo a local.
  { schema: "anime", table: "anime_anime", column: "rank", type: "INTEGER" },
  { schema: "anime", table: "anime_anime", column: "popularity", type: "INTEGER" },
  { schema: "anime", table: "anime_anime", column: "members", type: "INTEGER" },
  { schema: "anime", table: "anime_anime", column: "favoritesCount", type: "INTEGER" },
  { schema: "anime", table: "anime_anime", column: "scoredBy", type: "INTEGER" },
  { schema: "anime", table: "anime_anime", column: "airedFrom", type: "TIMESTAMP WITH TIME ZONE" },
  { schema: "anime", table: "anime_anime", column: "airedTo", type: "TIMESTAMP WITH TIME ZONE" },
  { schema: "anime", table: "anime_anime", column: "broadcastDay", type: "VARCHAR(255)" },
  { schema: "anime", table: "anime_anime", column: "origin", type: "VARCHAR(255)" },
  { schema: "anime", table: "anime_anime", column: "titles", type: "JSONB" },
  { schema: "anime", table: "anime_sync_state", column: "failedPages", type: "JSONB NOT NULL DEFAULT '[]'::jsonb" },
  { schema: "anime", table: "anime_anime", column: "episodesSyncedAt", type: "TIMESTAMP WITH TIME ZONE" },
  { schema: "anime", table: "anime_anime", column: "thumbnailsSyncedAt", type: "TIMESTAMP WITH TIME ZONE" },
  { schema: "anime", table: "anime_sync_state", column: "startedAt", type: "TIMESTAMP WITH TIME ZONE" },
  { schema: "anime", table: "anime_episodes", column: "edited", type: "BOOLEAN NOT NULL DEFAULT false" },
  { schema: "anime", table: "anime_anime", column: "adult", type: "BOOLEAN NOT NULL DEFAULT false" },
  { schema: "library", table: "library_watchlist", column: "notifyOnReady", type: "BOOLEAN NOT NULL DEFAULT false" },
  { schema: "library", table: "library_watchlist", column: "notifiedAt", type: "TIMESTAMP WITH TIME ZONE" },
  { schema: "library", table: "library_history", column: "hiddenFromResume", type: "BOOLEAN NOT NULL DEFAULT false" },
  // Doble factor y sesiones con dispositivo.
  { schema: "accounts", table: "accounts_accounts", column: "twoFactorEnabled", type: "BOOLEAN NOT NULL DEFAULT false" },
  { schema: "accounts", table: "accounts_accounts", column: "twoFactorSecret", type: "TEXT" },
  { schema: "accounts", table: "accounts_accounts", column: "twoFactorBackupCodes", type: "JSONB" },
  { schema: "accounts", table: "accounts_sessions", column: "family", type: "UUID NOT NULL DEFAULT gen_random_uuid()" },
  { schema: "accounts", table: "accounts_sessions", column: "startedAt", type: "TIMESTAMP WITH TIME ZONE" },
  { schema: "accounts", table: "accounts_sessions", column: "browser", type: "VARCHAR(40)" },
  { schema: "accounts", table: "accounts_sessions", column: "os", type: "VARCHAR(40)" },
  { schema: "accounts", table: "accounts_sessions", column: "deviceType", type: "VARCHAR(10)" },
  { schema: "accounts", table: "accounts_sessions", column: "location", type: "VARCHAR(120)" },
];

const exists = async (schema, table) => {
  const [[row]] = await db.query(`SELECT to_regclass('"${schema}"."${table}"') AS oid;`);
  return Boolean(row?.oid);
};

// Corre ANTES de `db.sync()`: si el modelo declara un indice sobre una columna
// nueva, la columna tiene que existir ya o la creacion del indice falla.
// En una base vacia no hay nada que migrar — sync creara las tablas completas.
const ensureColumns = async () => {
  if (!COLUMNS.length) return;

  for (const { schema, table, column, type } of COLUMNS) {
    try {
      if (!(await exists(schema, table))) continue;

      await db.query(
        `ALTER TABLE "${schema}"."${table}" ADD COLUMN IF NOT EXISTS "${column}" ${type};`
      );
    } catch (err) {
      syslog.fail('Migrations', `${schema}.${table}.${column}: ${err.message}`);
    }
  }

  await backfillSessions();
  await markAdult();

  syslog.ok('MIGRATIONS STATUS', 'READY');
};

// Marca como +18 lo que ya estaba en base antes de existir la columna: clasificacion
// Rx o genero Hentai (id 12 en MAL). Idempotente y barato: solo toca filas aun sin marcar.
const markAdult = async () => {
  try {
    if (!(await exists("anime", "anime_anime"))) return;

    await db.query(`
      UPDATE "anime"."anime_anime" a SET "adult" = true
       WHERE a."adult" = false AND (
         a."rating" ILIKE 'rx%' OR EXISTS (
           SELECT 1 FROM "anime"."anime_anime_genres" ag
             JOIN "anime"."anime_genres" g ON g."id" = ag."genreId"
            WHERE ag."animeId" = a."id" AND g."malId" = 12
         )
       );
    `);
  } catch (err) {
    syslog.fail('Migrations', `adult backfill: ${err.message}`);
  }
};

// Antes de existir las familias cada renovacion dejaba una fila viva 30 dias, y al añadir la columna
// `family` cada una recibio un UUID propio: el listado mostraba una "sesion" por renovacion y sin
// navegador ni sistema. Se agrupan las filas antiguas (sin `startedAt`) por cuenta y User-Agent, que
// es lo que identifica un dispositivo, y se rellenan sus datos. Tocar `startedAt` las deja fuera de
// la siguiente pasada, asi que es idempotente.
const backfillSessions = async () => {
  try {
    if (!(await exists("accounts", "accounts_sessions"))) return;

    const [agents] = await db.query(
      `SELECT DISTINCT "agent" FROM "accounts"."accounts_sessions" WHERE "startedAt" IS NULL;`
    );

    for (const { agent } of agents) {
      const { browser, os, deviceType } = describe({ agent });

      await db.query(
        `UPDATE "accounts"."accounts_sessions"
            SET "family" = md5("accountId"::text || COALESCE("agent", ''))::uuid,
                "browser" = :browser, "os" = :os, "deviceType" = :deviceType,
                "startedAt" = "createdAt"
          WHERE "startedAt" IS NULL AND "agent" IS NOT DISTINCT FROM :agent;`,
        { replacements: { browser, os, deviceType, agent } }
      );
    }
  } catch (err) {
    syslog.fail('Migrations', `sessions backfill: ${err.message}`);
  }
};

module.exports = { ensureColumns };
