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
  // Perfiles multiples: cada cuenta tiene varios y cada uno su propia biblioteca.
  { schema: "profile", table: "profile_profiles", column: "isMain", type: "BOOLEAN NOT NULL DEFAULT false" },
  { schema: "profile", table: "profile_profiles", column: "isKids", type: "BOOLEAN NOT NULL DEFAULT false" },
  { schema: "profile", table: "profile_profiles", column: "pinHash", type: "TEXT" },
  { schema: "library", table: "library_watchlist", column: "profileId", type: "INTEGER REFERENCES \"profile\".\"profile_profiles\"(\"id\") ON DELETE CASCADE" },
  { schema: "library", table: "library_favorites", column: "profileId", type: "INTEGER REFERENCES \"profile\".\"profile_profiles\"(\"id\") ON DELETE CASCADE" },
  { schema: "library", table: "library_history", column: "profileId", type: "INTEGER REFERENCES \"profile\".\"profile_profiles\"(\"id\") ON DELETE CASCADE" },
  { schema: "library", table: "library_ratings", column: "profileId", type: "INTEGER REFERENCES \"profile\".\"profile_profiles\"(\"id\") ON DELETE CASCADE" },
  { schema: "manga", table: "manga_manga", column: "rating", type: "VARCHAR(10)" },
  // Los capitulos de manga pasan a tener idioma: los existentes son en español.
  { schema: "manga", table: "manga_chapters", column: "language", type: "VARCHAR(16) NOT NULL DEFAULT 'es'" },
  { schema: "manga", table: "manga_chapters", column: "languageLabel", type: "VARCHAR(80)" },
  { schema: "manga", table: "manga_manga", column: "defaultLanguage", type: "VARCHAR(16)" },
  { schema: "library", table: "library_comments", column: "profileId", type: "INTEGER REFERENCES \"profile\".\"profile_profiles\"(\"id\") ON DELETE CASCADE" },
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
  await migrateProfiles();
  await migrateMangaLanguages();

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

// Columnas de un indice unico (en orden) de una tabla, y si lo respalda una restriccion UNIQUE.
const uniqueIndexes = async (schema, table) => {
  const [rows] = await db.query(
    `SELECT i.relname AS name, c.conname AS "constraint",
            (SELECT array_agg(a.attname::text ORDER BY k.ord)
               FROM unnest(x.indkey) WITH ORDINALITY AS k(attnum, ord)
               JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum) AS columns
       FROM pg_index x
       JOIN pg_class i ON i.oid = x.indexrelid
       JOIN pg_class t ON t.oid = x.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       LEFT JOIN pg_constraint c ON c.conindid = x.indexrelid AND c.contype = 'u'
      WHERE n.nspname = :schema AND t.relname = :table AND x.indisunique AND NOT x.indisprimary;`,
    { replacements: { schema, table } }
  );

  return rows;
};

// Quita el unico que cubre EXACTAMENTE esas columnas (si existe).
const dropUnique = async (schema, table, columns) => {
  for (const index of await uniqueIndexes(schema, table)) {
    if (index.columns.join(",") !== columns.join(",")) continue;

    await db.query(
      index.constraint
        ? `ALTER TABLE "${schema}"."${table}" DROP CONSTRAINT "${index.constraint}";`
        : `DROP INDEX "${schema}"."${index.name}";`
    );
  }
};

// Lo personal de cada perfil y la pareja que antes era unica por cuenta.
const PERSONAL = [
  ["library_watchlist", ["animeId"]],
  ["library_favorites", ["animeId"]],
  ["library_history", ["episodeId"]],
  ["library_ratings", ["animeId"]],
  ["library_comments", null],
];

// De "un perfil por cuenta" a varios. Idempotente: cada paso solo toca lo que aun no esta migrado.
//   1. El perfil que ya existia pasa a ser el principal.
//   2. Lo que cada cuenta tenia (lista, favoritos, historial, valoraciones, comentarios) pasa a su
//      perfil principal: nadie pierde nada.
//   3. Los unicos por cuenta se sustituyen por unicos por perfil (los crea `db.sync` desde el modelo).
const migrateProfiles = async () => {
  try {
    if (!(await exists("profile", "profile_profiles"))) return;

    await dropUnique("profile", "profile_profiles", ["accountId"]);

    await db.query(`
      UPDATE "profile"."profile_profiles" p SET "isMain" = true
       WHERE p."id" IN (SELECT MIN("id") FROM "profile"."profile_profiles" GROUP BY "accountId")
         AND NOT EXISTS (SELECT 1 FROM "profile"."profile_profiles" m WHERE m."accountId" = p."accountId" AND m."isMain");
    `);

    for (const [table, pair] of PERSONAL) {
      if (!(await exists("library", table))) continue;

      await db.query(`
        UPDATE "library"."${table}" t SET "profileId" = p."id"
          FROM "profile"."profile_profiles" p
         WHERE t."profileId" IS NULL AND p."accountId" = t."accountId" AND p."isMain";
      `);

      if (pair) await dropUnique("library", table, ["accountId", ...pair]);

      // Si algo quedo sin perfil (cuenta sin perfil) el NOT NULL falla y se deja como esta.
      await db.query(`ALTER TABLE "library"."${table}" ALTER COLUMN "profileId" SET NOT NULL;`).catch((err) =>
        syslog.fail('Migrations', `${table}.profileId sin perfil: ${err.message}`)
      );
    }
  } catch (err) {
    syslog.fail('Migrations', `profiles migration: ${err.message}`);
  }
};

// El unico de un capitulo era (obra, numero); con idiomas pasa a (obra, numero, idioma), que crea `db.sync`
// desde el modelo. Idempotente: si ya no existe el antiguo no hace nada.
const migrateMangaLanguages = async () => {
  try {
    if (!(await exists("manga", "manga_chapters"))) return;

    await dropUnique("manga", "manga_chapters", ["mangaId", "number"]);
  } catch (err) {
    syslog.fail('Migrations', `manga languages: ${err.message}`);
  }
};

module.exports = { ensureColumns };
