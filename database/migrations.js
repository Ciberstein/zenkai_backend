const { db } = require("./config");
const syslog = require("../utils/syslog.util");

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

module.exports = { ensureColumns };
