const { db } = require("../../database/config");
const AppError = require("../../utils/appError");

// Escrituras del uploader (zenkai_uploader): publicar episodios y capitulos, gestionar subtitulos, fuentes y marcas,
// y sincronizar fichas. Son las mismas consultas que la aplicacion ejecutaba cuando se conectaba directo a la base,
// agrupadas en operaciones con nombre (`OPS`): el uploader manda el nombre y sus datos, nunca SQL. Lo que vive en
// R2 (videos, paginas, .vtt) lo sigue subiendo el uploader; aqui solo se toca la base.
//
// Cada operacion valida lo que recibe y, si algo no cuadra, responde 4xx con un mensaje en español que el
// uploader enseña tal cual.

// Adaptador con la forma de pg sobre el pool del backend: `query(sql, params)` → `{ rows, rowCount }` y
// `connect()` → un cliente para transacciones (BEGIN / COMMIT). Asi las consultas se copian sin cambios.
const connect = async () => {
  const client = await db.connectionManager.getConnection({ type: "write" });
  return {
    query: (sql, params = []) => client.query(sql, params),
    release: () => db.connectionManager.releaseConnection(client),
  };
};

const pool = {
  connect,
  query: async (sql, params = []) => {
    const conn = await connect();
    try { return await conn.query(sql, params); } finally { conn.release(); }
  },
};

const transaction = async (fn) => {
  const conn = await pool.connect();

  try {
    await conn.query("BEGIN");
    const result = await fn(conn);
    await conn.query("COMMIT");
    return result;
  } catch (err) {
    await conn.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
};

// ─── Validacion ──────────────────────────────────────────────────────────────

const bad = (message, status = 400) => new AppError(message, status);

const int = (value, name, min = 1) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) throw bad(`${name} no es válido`);
  return n;
};

const num = (value, name, min = 0) => {
  const n = Number(value);
  if (value === null || value === "" || !Number.isFinite(n) || n < min) throw bad(`${name} no es válido`);
  return n;
};

const text = (value, name, { max = 255, optional = false } = {}) => {
  if (value === undefined || value === null) {
    if (optional) return null;
    throw bad(`Falta ${name}`);
  }
  if (typeof value !== "string" && typeof value !== "number") throw bad(`${name} no es válido`);
  const s = String(value);
  if (s.length > max) throw bad(`${name} es demasiado largo`);
  return s;
};

const url = (value, name, optional = false) => {
  const s = text(value, name, { max: 2048, optional });
  if (s !== null && !/^https?:\/\//i.test(s)) throw bad(`${name} debe ser una URL http(s)`);
  return s;
};

const list = (value, name, max) => {
  if (!Array.isArray(value)) throw bad(`${name} debe ser una lista`);
  if (value.length > max) throw bad(`${name} tiene demasiados elementos`);
  return value;
};

const isoDate = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw bad("Fecha no válida");
  return parsed;
};

const CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/;
const SEGMENTS = new Set(["intro", "outro", "recap"]);

const code = (value, message = "El idioma debe ser un codigo como es, en o es-419") => {
  const c = String(value ?? "").trim().toLowerCase();
  if (!CODE.test(c)) throw bad(message);
  return c;
};

const segmentType = (value) => {
  if (!SEGMENTS.has(value)) throw bad("Tipo de marca desconocido");
  return value;
};

// ─── Anime: episodio ─────────────────────────────────────────────────────────

// Anime y episodio por malId y numero, con las fuentes HLS activas. null si el anime no existe; sin episodio,
// `episodeId` es null.
const episodeLocate = async ({ malId, number }) => {
  const { rows } = await pool.query(
    `SELECT a.id AS "animeId", a.title, e.id AS "episodeId", e.number
       FROM anime.anime_anime a
       LEFT JOIN anime.anime_episodes e ON e."animeId" = a.id AND e.number = $2
      WHERE a."malId" = $1`,
    [int(malId, "malId"), num(number, "El número de episodio")],
  );
  const found = rows[0];
  if (!found) return null;

  const hls = found.episodeId
    ? (await pool.query(`SELECT server, language, url FROM anime.anime_sources WHERE "episodeId" = $1 AND type = 'hls' AND active = true`, [found.episodeId])).rows
    : [];

  return { ...found, hls };
};

const episodeNumbers = async ({ malId, except }) => (await pool.query(
  `SELECT e.number FROM anime.anime_episodes e JOIN anime.anime_anime a ON a.id = e."animeId" WHERE a."malId" = $1 AND e.number <> $2 ORDER BY e.number`,
  [int(malId, "malId"), num(except, "El número de episodio")],
)).rows.map((r) => r.number);

// Lo que la ventana "Gestionar" enseña del episodio (los audios salen del manifiesto en R2).
const episodeState = async ({ episodeId }) => {
  const id = int(episodeId, "episodeId");

  const [episode, sources, subs, segments] = await Promise.all([
    pool.query(`SELECT title, to_char(aired::date, 'YYYY-MM-DD') AS aired FROM anime.anime_episodes WHERE id = $1`, [id]),
    pool.query(`SELECT id, server, type, quality, language::text AS language, url, active FROM anime.anime_sources WHERE "episodeId" = $1 ORDER BY id`, [id]),
    pool.query(`SELECT id, language, label, url, "default" FROM anime.anime_subtitles WHERE "episodeId" = $1 AND active = true ORDER BY "default" DESC, language`, [id]),
    pool.query(`SELECT type, start, "end", source FROM anime.anime_segments WHERE "episodeId" = $1 ORDER BY start`, [id]),
  ]);

  return { episode: episode.rows[0], sources: sources.rows, subs: subs.rows, segments: segments.rows };
};

// Repetir la publicacion reemplaza lo anterior en vez de duplicarlo. Todo en una transaccion:
// o queda el episodio completo, o no cambia nada.
const episodeRegister = async (args) => {
  const episodeId = int(args.episodeId, "episodeId");
  const server = text(args.server, "el servidor", { max: 100 });
  const language = text(args.language, "el idioma", { max: 20 });
  const master = url(args.master, "master");
  const base = url(args.base, "base");
  const thumbnail = url(args.thumbnail, "thumbnail", true);
  const defaultSub = text(args.defaultSub, "defaultSub", { max: 20, optional: true });
  const subs = list(args.subs ?? [], "subs", 50).map((s) => ({
    lang: text(s?.lang, "el idioma del subtítulo", { max: 20 }),
    label: text(s?.label, "el nombre del subtítulo", { optional: true }),
    name: text(s?.name, "el archivo del subtítulo", { max: 100, optional: true }),
  }));
  if (subs.some((s) => s.name && !/^[A-Za-z0-9._-]+$/.test(s.name))) throw bad("Nombre de archivo de subtítulo no válido");

  await transaction(async (conn) => {
    await conn.query(`DELETE FROM anime.anime_sources WHERE "episodeId" = $1 AND server = $2`, [episodeId, server]);
    await conn.query(
      `INSERT INTO anime.anime_sources ("episodeId", server, url, type, quality, language, active, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'hls', 'auto', $4, true, now(), now())`,
      [episodeId, server, master, language],
    );

    await conn.query(`DELETE FROM anime.anime_subtitles WHERE "episodeId" = $1`, [episodeId]);

    // Por defecto en espanol si hay (la interfaz lo esta); si no, el primero.
    const wanted = defaultSub ?? (subs.find((s) => s.lang === "es") ?? subs.find((s) => s.lang.split("-")[0] === "es") ?? subs[0])?.lang;
    let defaulted = false;

    for (const sub of subs) {
      const isDefault = !defaulted && sub.lang === wanted;
      if (isDefault) defaulted = true;

      await conn.query(
        `INSERT INTO anime.anime_subtitles ("episodeId", language, label, url, "default", active, "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, true, now(), now())`,
        [episodeId, sub.lang, sub.label, `${base}subs/${sub.name ?? sub.lang}.vtt`, isDefault],
      );
    }

    if (thumbnail) await conn.query(`UPDATE anime.anime_episodes SET thumbnail = $2, "updatedAt" = now() WHERE id = $1`, [episodeId, thumbnail]);
  });

  return { registered: true };
};

// Marcas de AniSkip: lo puesto a mano por un admin nunca se pisa.
const segmentsSave = async (args) => {
  const episodeId = int(args.episodeId, "episodeId");
  const times = list(args.times ?? [], "times", 10).map((t) => ({
    type: segmentType(t?.type),
    start: num(t?.start, "El inicio"),
    end: num(t?.end, "El final"),
    confidence: t?.confidence === undefined || t?.confidence === null ? null : num(t.confidence, "La confianza"),
  }));

  let saved = 0;
  let kept = 0;

  // Lo que AniSkip dio antes y ya no vale (un tramo erroneo) se quita; lo manual o detectado se queda.
  // Sin ningun resultado no se borra nada.
  if (times.length) {
    await pool.query(`DELETE FROM anime.anime_segments WHERE "episodeId" = $1 AND source = 'aniskip' AND type <> ALL($2)`, [episodeId, times.map((t) => t.type)]);
  }

  for (const time of times) {
    const { rows } = await pool.query(`SELECT source FROM anime.anime_segments WHERE "episodeId" = $1 AND type = $2`, [episodeId, time.type]);

    if (rows[0]?.source === "manual") { kept += 1; continue; }

    if (rows[0]) {
      await pool.query(
        `UPDATE anime.anime_segments SET start = $3, "end" = $4, source = 'aniskip', confidence = $5, "updatedAt" = now()
          WHERE "episodeId" = $1 AND type = $2`,
        [episodeId, time.type, time.start, time.end, time.confidence],
      );
    } else {
      await pool.query(
        `INSERT INTO anime.anime_segments ("episodeId", type, start, "end", source, confidence, "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, 'aniskip', $5, now(), now())`,
        [episodeId, time.type, time.start, time.end, time.confidence],
      );
    }

    saved += 1;
  }

  return { saved, kept };
};

// ─── Anime: subtitulos ───────────────────────────────────────────────────────

// Sube (o reemplaza) la pista de un idioma: el .vtt ya esta en R2.
const subtitleReplace = async (args) => {
  const episodeId = int(args.episodeId, "episodeId");
  const language = code(args.language);
  const label = text(args.label, "el nombre").trim();
  const link = url(args.url, "url");
  if (!label) throw bad("Falta el nombre");

  await transaction(async (conn) => {
    if (args.makeDefault) await conn.query(`UPDATE anime.anime_subtitles SET "default" = false WHERE "episodeId" = $1`, [episodeId]);
    await conn.query(`DELETE FROM anime.anime_subtitles WHERE "episodeId" = $1 AND language = $2`, [episodeId, language]);
    await conn.query(
      `INSERT INTO anime.anime_subtitles ("episodeId", language, label, url, "default", active, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, true, now(), now())`,
      [episodeId, language, label, link, Boolean(args.makeDefault)],
    );
  });

  return { saved: true };
};

const subtitleUpdate = async ({ episodeId: rawEpisode, id: rawId, label, language, makeDefault }) => {
  const episodeId = int(rawEpisode, "episodeId");
  const id = int(rawId, "id");

  const { rows } = await pool.query(`SELECT id, language FROM anime.anime_subtitles WHERE id = $1 AND "episodeId" = $2`, [id, episodeId]);
  if (!rows[0]) throw bad("El subtitulo ya no existe", 404);

  const sets = [];
  const values = [id];

  if (label !== undefined) {
    const clean = String(label).trim();
    if (!clean || clean.length > 60) throw bad("El nombre debe tener entre 1 y 60 caracteres");
    values.push(clean); sets.push(`label = $${values.length}`);
  }

  if (language !== undefined) {
    const lang = code(language);

    if (lang !== rows[0].language) {
      const clash = await pool.query(`SELECT 1 FROM anime.anime_subtitles WHERE "episodeId" = $1 AND language = $2`, [episodeId, lang]);
      if (clash.rows[0]) throw bad("Este episodio ya tiene subtitulos en ese idioma", 409);
    }

    values.push(lang); sets.push(`language = $${values.length}`);
  }

  if (makeDefault !== undefined) {
    if (makeDefault) await pool.query(`UPDATE anime.anime_subtitles SET "default" = false WHERE "episodeId" = $1`, [episodeId]);
    values.push(Boolean(makeDefault)); sets.push(`"default" = $${values.length}`);
  }

  if (sets.length) await pool.query(`UPDATE anime.anime_subtitles SET ${sets.join(", ")}, "updatedAt" = now() WHERE id = $1`, values);

  return { updated: sets.length > 0 };
};

// "En todos los episodios": el mismo cambio en la pista equivalente (mismo idioma y nombre) de otro episodio.
// false si ese episodio no la tiene.
const subtitleUpdateMatching = async (args) => {
  const episodeId = int(args.episodeId, "episodeId");
  const matchLanguage = text(args.matchLanguage, "matchLanguage", { max: 20 });
  const matchLabel = text(args.matchLabel, "matchLabel");
  const newLang = args.language === undefined ? undefined : code(args.language);
  const newLabel = args.label === undefined ? undefined : String(args.label).trim();
  if (newLabel !== undefined && (!newLabel || newLabel.length > 60)) throw bad("El nombre debe tener entre 1 y 60 caracteres");

  const { rows: found } = await pool.query(
    `SELECT id FROM anime.anime_subtitles WHERE "episodeId" = $1 AND language = $2 AND label = $3`,
    [episodeId, matchLanguage, matchLabel],
  );
  if (!found[0]) return false;

  if (newLang !== undefined && newLang !== matchLanguage) {
    const clash = await pool.query(`SELECT 1 FROM anime.anime_subtitles WHERE "episodeId" = $1 AND language = $2`, [episodeId, newLang]);
    if (clash.rows[0]) throw bad("ya tiene subtitulos en ese idioma", 409);
  }

  if (args.makeDefault) await pool.query(`UPDATE anime.anime_subtitles SET "default" = ("id" = $2) WHERE "episodeId" = $1`, [episodeId, found[0].id]);

  await pool.query(
    `UPDATE anime.anime_subtitles SET language = COALESCE($2, language), label = COALESCE($3, label), "updatedAt" = now() WHERE id = $1`,
    [found[0].id, newLang ?? null, newLabel ?? null],
  );
  return true;
};

// Borra una pista (por id, o la equivalente por idioma y nombre). Devuelve su URL y si otra pista usa el mismo
// archivo, para que el uploader decida si lo borra de R2.
const subtitleDelete = async (args) => {
  const episodeId = int(args.episodeId, "episodeId");

  const { rows } = args.id !== undefined
    ? await pool.query(`SELECT id, url FROM anime.anime_subtitles WHERE id = $1 AND "episodeId" = $2`, [int(args.id, "id"), episodeId])
    : await pool.query(
      `SELECT id, url FROM anime.anime_subtitles WHERE "episodeId" = $1 AND language = $2 AND label = $3`,
      [episodeId, text(args.matchLanguage, "matchLanguage", { max: 20 }), text(args.matchLabel, "matchLabel")],
    );
  if (!rows[0]) return { deleted: false };

  await pool.query(`DELETE FROM anime.anime_subtitles WHERE id = $1`, [rows[0].id]);
  const shared = await pool.query(`SELECT 1 FROM anime.anime_subtitles WHERE url = $1`, [rows[0].url]);

  return { deleted: true, url: rows[0].url, shared: Boolean(shared.rows[0]) };
};

// Una pista por `id` o, para lotes, por idioma (`from`; si hay varias, la predeterminada).
const subtitleGet = async ({ episodeId: rawEpisode, id, from }) => {
  const episodeId = int(rawEpisode, "episodeId");

  const { rows } = id !== undefined && id !== null
    ? await pool.query(`SELECT id, language, label, url, "default" FROM anime.anime_subtitles WHERE id = $1 AND "episodeId" = $2`, [int(id, "id"), episodeId])
    : await pool.query(
      `SELECT id, language, label, url, "default" FROM anime.anime_subtitles WHERE "episodeId" = $1 AND language = $2 AND active = true ORDER BY "default" DESC, id LIMIT 1`,
      [episodeId, String(from ?? "").trim().toLowerCase()],
    );
  if (!rows[0]) throw bad(id !== undefined && id !== null ? "El subtitulo ya no existe" : `No tiene subtitulos en ${from}`, 404);

  return rows[0];
};

// El .vtt se reescribio en R2: se marca la fila como cambiada.
const subtitleTouch = async ({ episodeId, id }) => {
  await pool.query(`UPDATE anime.anime_subtitles SET "updatedAt" = now() WHERE id = $1 AND "episodeId" = $2`, [int(id, "id"), int(episodeId, "episodeId")]);
  return { touched: true };
};

// Los subtitulos activos del episodio, la predeterminada primero (para volver a publicarlos o recortarlos).
const subtitlesActive = async ({ episodeId }) => (await pool.query(
  `SELECT language, label, url, "default" FROM anime.anime_subtitles WHERE "episodeId" = $1 AND active = true ORDER BY "default" DESC, id`,
  [int(episodeId, "episodeId")],
)).rows;

// ─── Anime: fuentes y marcas ─────────────────────────────────────────────────

const sourceDelete = async ({ episodeId: rawEpisode, id: rawId }) => {
  const episodeId = int(rawEpisode, "episodeId");
  const id = int(rawId, "id");

  const { rows } = await pool.query(`SELECT url FROM anime.anime_sources WHERE id = $1 AND "episodeId" = $2`, [id, episodeId]);
  if (!rows[0]) throw bad("Esa fuente ya no existe", 404);

  await pool.query(`DELETE FROM anime.anime_sources WHERE id = $1`, [id]);
  const shared = await pool.query(`SELECT 1 FROM anime.anime_sources WHERE url = $1`, [rows[0].url]);

  return { url: rows[0].url, shared: Boolean(shared.rows[0]) };
};

// Marca puesta a mano (segundos): `source = manual`, asi que sincronizar con AniSkip no la pisa.
const segmentWrite = async (args) => {
  const episodeId = int(args.episodeId, "episodeId");
  const type = segmentType(args.type);
  const start = Number(args.start);
  const end = Number(args.end);
  if (!(start >= 0) || !(end > start)) throw bad("El final debe ser posterior al inicio");

  const { rowCount } = await pool.query(
    `UPDATE anime.anime_segments SET start = $3, "end" = $4, source = 'manual', confidence = NULL, "updatedAt" = now() WHERE "episodeId" = $1 AND type = $2`,
    [episodeId, type, start, end],
  );

  if (!rowCount) {
    await pool.query(
      `INSERT INTO anime.anime_segments ("episodeId", type, start, "end", source, confidence, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'manual', NULL, now(), now())`,
      [episodeId, type, start, end],
    );
  }

  return { saved: true };
};

const segmentDelete = async ({ episodeId, type }) => (await pool.query(
  `DELETE FROM anime.anime_segments WHERE "episodeId" = $1 AND type = $2`,
  [int(episodeId, "episodeId"), segmentType(type)],
)).rowCount > 0;

const segmentsOf = async ({ episodeId }) => (await pool.query(
  `SELECT type, start, "end" FROM anime.anime_segments WHERE "episodeId" = $1`,
  [int(episodeId, "episodeId")],
)).rows;

// Tras recortar un episodio: las marcas se mueven con el corte y las que caen en lo quitado desaparecen.
// changes: [{ type, start, end }] o [{ type, remove: true }].
const segmentsMove = async (args) => {
  const episodeId = int(args.episodeId, "episodeId");
  const changes = list(args.changes ?? [], "changes", 10);

  for (const change of changes) {
    const type = segmentType(change?.type);

    if (change.remove) {
      await pool.query(`DELETE FROM anime.anime_segments WHERE "episodeId" = $1 AND type = $2`, [episodeId, type]);
    } else {
      await pool.query(
        `UPDATE anime.anime_segments SET start = $3, "end" = $4, "updatedAt" = now() WHERE "episodeId" = $1 AND type = $2`,
        [episodeId, type, Math.round(num(change.start, "El inicio")), Math.round(num(change.end, "El final"))],
      );
    }
  }

  return { moved: changes.length };
};

// ─── Anime: datos ────────────────────────────────────────────────────────────

const checkTitleAndDate = (title, aired) => {
  const t = String(title ?? "").trim() || null;
  const d = String(aired ?? "").trim() || null;

  if (d && (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(new Date(d).getTime()))) throw bad("La fecha debe ser AAAA-MM-DD");
  if (t && t.length > 255) throw bad("El titulo es demasiado largo (maximo 255 caracteres)");

  return { title: t, aired: d };
};

// Titulo y fecha de estreno de UN episodio. Se marca como corregido a mano (`edited`), igual que en el admin,
// para que la siguiente sincronizacion con Jikan/Kitsu no lo devuelva a lo de antes.
const episodeUpdate = async (args) => {
  const { title, aired } = checkTitleAndDate(args.title, args.aired);
  await pool.query(`UPDATE anime.anime_episodes SET title = $2, aired = $3, edited = true, "updatedAt" = now() WHERE id = $1`, [int(args.episodeId, "episodeId"), title, aired]);
  return { updated: true };
};

// Destacado y visible del anime (lo mismo que los interruptores del panel de la web). Solo cambia lo que llega.
const animeFlags = async ({ malId, featured, visible }) => {
  const set = [];
  const values = [int(malId, "malId")];

  for (const [column, value] of [["featured", featured], ["visible", visible]]) {
    if (typeof value !== "boolean") continue;
    values.push(value);
    set.push(`${column} = $${values.length}`);
  }
  if (!set.length) throw bad("No hay nada que cambiar");

  const { rows } = await pool.query(`UPDATE anime.anime_anime SET ${set.join(", ")}, "updatedAt" = now() WHERE "malId" = $1 RETURNING featured, visible`, values);
  if (!rows[0]) throw bad(`No hay ningun anime con malId ${malId} en la base`, 404);

  return rows[0];
};

// Crea un episodio a mano (animes sin lista de episodios en Jikan/Kitsu). Queda marcado como editado a mano
// para que una sincronizacion posterior no lo pise.
const episodeCreate = async (args) => {
  const malId = int(args.malId, "malId");
  const n = Number(args.number);
  if (!Number.isInteger(n) || n < 1 || n > 99999) throw bad("El número de episodio debe ser un entero positivo");
  const { title, aired } = checkTitleAndDate(args.title, args.aired);

  const { rows } = await pool.query(`SELECT id FROM anime.anime_anime WHERE "malId" = $1`, [malId]);
  if (!rows[0]) throw bad(`No hay ningun anime con malId ${malId} en la base`, 404);

  const exists = await pool.query(`SELECT 1 FROM anime.anime_episodes WHERE "animeId" = $1 AND number = $2`, [rows[0].id, n]);
  if (exists.rowCount) throw bad(`El episodio ${n} ya existe`, 409);

  await pool.query(
    `INSERT INTO anime.anime_episodes ("animeId", number, title, filler, recap, aired, visible, edited, "createdAt", "updatedAt")
     VALUES ($1, $2, $3, false, false, $4, true, true, now(), now())`,
    [rows[0].id, n, title, aired],
  );

  return { created: n };
};

// Borra un episodio creado o corregido a mano (`edited`) con sus fuentes, subtitulos y marcas. Sus archivos de R2
// los borra despues el uploader. Los que vienen tal cual de la sincronizacion no se borran: volverian solos.
const episodeDelete = async (args) => {
  const episodeId = int(args.episodeId, "episodeId");
  const { rows } = await pool.query(`SELECT edited FROM anime.anime_episodes WHERE id = $1`, [episodeId]);
  if (!rows[0]?.edited) throw bad("Solo se pueden eliminar episodios creados o editados a mano");

  await transaction(async (conn) => {
    for (const table of ["anime_sources", "anime_subtitles", "anime_segments"]) {
      await conn.query(`DELETE FROM anime.${table} WHERE "episodeId" = $1`, [episodeId]);
    }
    await conn.query(`DELETE FROM anime.anime_episodes WHERE id = $1`, [episodeId]);
  });

  return { deleted: true };
};

// ─── Anime: sincronizacion ───────────────────────────────────────────────────
// La ficha se pide aqui a Jikan; las listas de episodios y miniaturas las trae el uploader (con sus pausas y su
// registro de progreso) y aqui solo se guardan.

const JIKAN = "https://api.jikan.moe/v4";

const slugify = (value) => String(value ?? "")
  .normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);

const date = (value) => {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const jikan = async (path) => {
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(`${JIKAN}${path}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20000) });

    if (res.ok) return res.json();
    if (res.status === 404) return null;

    const retry = res.status === 429 || res.status >= 500;
    if (!retry || attempt >= 3) throw bad(`api.jikan.moe respondió ${res.status}`, 502);

    await new Promise((resolve) => setTimeout(resolve, Number(res.headers.get("retry-after")) * 1000 || 1500 * 2 ** attempt));
  }
};

const fromJikan = (p) => ({
  malId: p.mal_id,
  title: p.title,
  titleEnglish: p.title_english ?? null,
  titleJapanese: p.title_japanese ?? null,
  slug: `${slugify(p.title)}-${p.mal_id}`,
  synopsis: p.synopsis ?? null,
  type: p.type ?? null,
  status: p.status ?? null,
  episodesCount: p.episodes ?? null,
  duration: p.duration ?? null,
  rating: p.rating ?? null,
  score: p.score ?? null,
  season: p.season ?? null,
  year: p.year ?? p.aired?.prop?.from?.year ?? null,
  image: p.images?.webp?.large_image_url ?? p.images?.jpg?.large_image_url ?? null,
  trailer: p.trailer?.embed_url ?? null,
  studios: JSON.stringify(p.studios?.map(({ mal_id, name }) => ({ mal_id, name })) ?? []),
  rank: p.rank ?? null,
  popularity: p.popularity ?? null,
  members: p.members ?? null,
  favoritesCount: p.favorites ?? null,
  scoredBy: p.scored_by ?? null,
  airedFrom: date(p.aired?.from),
  airedTo: date(p.aired?.to),
  broadcastDay: p.broadcast?.day?.toLowerCase() ?? null,
  origin: p.source ?? null,
  titles: JSON.stringify(p.titles?.map(({ type, title }) => ({ type, title })) ?? []),
});

const genresOf = (p) => [...(p.genres ?? []), ...(p.themes ?? [])].map(({ mal_id, name }) => ({ malId: mal_id, name, slug: slugify(name) }));

const checkMalId = (malId) => {
  const id = Number(malId);
  if (!Number.isInteger(id) || id < 1) throw bad("El ID de MyAnimeList debe ser un número entero");
  return id;
};

const animeOf = async ({ malId }) => {
  const id = checkMalId(malId);
  const { rows } = await pool.query(`SELECT id, title FROM anime.anime_anime WHERE "malId" = $1`, [id]);
  if (!rows[0]) throw bad(`El anime ${id} no está en la base: impórtalo primero`, 404);
  return rows[0];
};

const animeImport = async ({ malId }) => {
  const id = checkMalId(malId);
  const payload = (await jikan(`/anime/${id}/full`))?.data;
  if (!payload) throw bad(`MyAnimeList no tiene un anime con el ID ${id}`, 404);

  const row = fromJikan(payload);
  const cols = Object.keys(row);
  const quoted = cols.map((c) => `"${c}"`);
  const update = cols.filter((c) => c !== "malId").map((c) => `"${c}" = EXCLUDED."${c}"`).join(", ");
  const genres = genresOf(payload);

  return transaction(async (conn) => {
    // `visible` y `featured` solo se fijan al crear: reimportar no debe volver a mostrar lo que se oculto.
    const { rows } = await conn.query(
      `INSERT INTO anime.anime_anime (${quoted.join(", ")}, "syncedAt", visible, featured, "createdAt", "updatedAt")
       VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}, now(), true, false, now(), now())
       ON CONFLICT ("malId") DO UPDATE SET ${update}, "syncedAt" = now(), "updatedAt" = now()
       RETURNING id, title, (xmax = 0) AS created`,
      cols.map((c) => row[c]),
    );

    const anime = rows[0];

    if (genres.length) {
      for (const g of genres) {
        await conn.query(
          `INSERT INTO anime.anime_genres ("malId", name, slug, "createdAt", "updatedAt") VALUES ($1, $2, $3, now(), now()) ON CONFLICT DO NOTHING`,
          [g.malId, g.name, g.slug],
        );
      }

      const { rows: found } = await conn.query(`SELECT id FROM anime.anime_genres WHERE "malId" = ANY($1)`, [genres.map((g) => g.malId)]);
      await conn.query(`DELETE FROM anime.anime_anime_genres WHERE "animeId" = $1`, [anime.id]);

      for (const g of found) await conn.query(`INSERT INTO anime.anime_anime_genres ("animeId", "genreId") VALUES ($1, $2)`, [anime.id, g.id]);
    }

    return { malId: id, title: anime.title, created: anime.created, genres: genres.length };
  });
};

// Lista de episodios (Jikan o Kitsu, la trae el uploader). Titulos o fechas corregidos a mano (`edited`) no se tocan.
const episodesSync = async (args) => {
  const anime = await animeOf(args);
  const episodes = list(args.list, "La lista de episodios", 10000).map((e) => ({
    number: int(e?.number, "El número de episodio", 0),
    title: text(e?.title, "El título", { max: 2000, optional: true }),
    filler: Boolean(e?.filler),
    recap: Boolean(e?.recap),
    aired: isoDate(e?.aired),
  }));

  const { rows: edited } = await pool.query(`SELECT number FROM anime.anime_episodes WHERE "animeId" = $1 AND edited = true`, [anime.id]);
  const skip = new Set(edited.map((r) => r.number));
  const rows = episodes.filter((e) => !skip.has(e.number));

  await transaction(async (conn) => {
    for (const e of rows) {
      await conn.query(
        `INSERT INTO anime.anime_episodes ("animeId", number, title, filler, recap, aired, visible, edited, "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, true, false, now(), now())
         ON CONFLICT ("animeId", number) DO UPDATE SET title = EXCLUDED.title, filler = EXCLUDED.filler, recap = EXCLUDED.recap, aired = EXCLUDED.aired, "updatedAt" = now()`,
        [anime.id, e.number, e.title, e.filler, e.recap, e.aired],
      );
    }

    await conn.query(`UPDATE anime.anime_anime SET "episodesSyncedAt" = now() WHERE id = $1`, [anime.id]);
  });

  return { total: episodes.length, updated: rows.length, edited: episodes.length - rows.length };
};

// Miniaturas de Kitsu para los episodios que no tienen: nunca se pisa una propia.
const thumbnailsSave = async (args) => {
  const anime = await animeOf(args);
  const found = list(args.found ?? [], "Las miniaturas", 10000).map((f) => ({ number: int(f?.number, "El número de episodio", 0), thumbnail: url(f?.thumbnail, "La miniatura") }));

  let saved = 0;

  for (const { number, thumbnail } of found) {
    const res = await pool.query(
      `UPDATE anime.anime_episodes SET thumbnail = $3, "updatedAt" = now() WHERE "animeId" = $1 AND number = $2 AND thumbnail IS NULL`,
      [anime.id, number, thumbnail],
    );
    saved += res.rowCount;
  }

  await pool.query(`UPDATE anime.anime_anime SET "thumbnailsSyncedAt" = now() WHERE id = $1`, [anime.id]);

  return { saved };
};

// Episodios del anime con su duracion, para buscar sus marcas en AniSkip.
const episodesBrief = async (args) => {
  const anime = await animeOf(args);
  return (await pool.query(`SELECT id, number, duration FROM anime.anime_episodes WHERE "animeId" = $1 ORDER BY number`, [anime.id])).rows;
};

// ─── Manga ───────────────────────────────────────────────────────────────────

const DEFAULT_LANGUAGE = "es";

const languageOf = (value) => {
  const c = String(value ?? "").trim().toLowerCase();
  return CODE.test(c) ? c : DEFAULT_LANGUAGE;
};

// El español conserva la ruta de siempre (lo ya subido vive ahi); el resto de idiomas cuelgan de su codigo.
const keyOf = (malId, number, language = DEFAULT_LANGUAGE) =>
  `manga/${malId}/${language === DEFAULT_LANGUAGE ? "" : `${language}/`}${String(number).replace(".", "_")}/`;

const chapterNumber = (value) => {
  const n = Number(value);
  if (value === null || value === "" || !Number.isFinite(n) || n < 0) throw bad("El número de capítulo no es válido");
  return n;
};

const mangaOf = async ({ malId }) => {
  const id = int(malId, "malId");
  const { rows } = await pool.query(`SELECT id, title FROM manga.manga_manga WHERE "malId" = $1`, [id]);
  if (!rows[0]) throw bad(`El manga ${id} no está en la base: impórtalo primero`, 404);
  return rows[0];
};

// URLs de las paginas ya subidas de ese numero de capitulo (en cualquier idioma), para reutilizarlas.
const chapterPageUrls = async ({ malId, number }) => {
  const manga = await mangaOf({ malId });
  return (await pool.query(
    `SELECT p.url FROM manga.manga_pages p JOIN manga.manga_chapters c ON c.id = p."chapterId" WHERE c."mangaId" = $1 AND c.number = $2 LIMIT 600`,
    [manga.id, chapterNumber(number)],
  )).rows.map((r) => r.url);
};

// Registra un capitulo ya subido a R2 (o lo reemplaza) con sus paginas, en una transaccion.
const chapterPublish = async (args) => {
  const manga = await mangaOf(args);
  const number = chapterNumber(args.number);
  const language = languageOf(args.language);
  const label = String(args.languageLabel ?? "").trim().slice(0, 80) || null;
  const title = text(args.title || null, "El título", { max: 255, optional: true });
  const volume = args.volume === undefined || args.volume === null || args.volume === "" ? null : num(args.volume, "El volumen");
  const pages = list(args.pages, "Las páginas", 2000).map((p) => ({
    number: int(p?.number, "El número de página"),
    url: url(p?.url, "La página"),
    width: p?.width === undefined || p?.width === null ? null : int(p.width, "El ancho", 0),
    height: p?.height === undefined || p?.height === null ? null : int(p.height, "El alto", 0),
  }));
  if (!pages.length) throw bad("El capítulo no tiene páginas");

  const early = Number(args.earlyDays) > 0 ? new Date(Date.now() + Number(args.earlyDays) * 86_400_000) : null;

  return transaction(async (conn) => {
    const { rows } = await conn.query(
      `INSERT INTO manga.manga_chapters ("mangaId", number, language, "languageLabel", title, volume, "pageCount", visible, "publishedAt", "earlyUntil", "createdAt", "updatedAt")
       VALUES ($1, $2, $7, $8, $3, $4, $5, true, now(), $6, now(), now())
       ON CONFLICT ("mangaId", number, language) DO UPDATE
         SET title = EXCLUDED.title, "languageLabel" = EXCLUDED."languageLabel", volume = EXCLUDED.volume, "pageCount" = EXCLUDED."pageCount", visible = true,
             "earlyUntil" = EXCLUDED."earlyUntil", "publishedAt" = COALESCE(manga.manga_chapters."publishedAt", now()), "updatedAt" = now()
       RETURNING id, (xmax = 0) AS created`,
      [manga.id, number, title, volume, pages.length, early, language, label],
    );

    const chapterId = rows[0].id;
    await conn.query(`DELETE FROM manga.manga_pages WHERE "chapterId" = $1`, [chapterId]);

    for (const p of pages) {
      await conn.query(`INSERT INTO manga.manga_pages ("chapterId", number, url, width, height) VALUES ($1, $2, $3, $4, $5)`, [chapterId, p.number, p.url, p.width, p.height]);
    }

    return { chapterId, created: rows[0].created };
  });
};

// Un capitulo es (numero, idioma): borrar o ocultar uno no toca el mismo numero en otro idioma.
const chapterRemove = async (args) => {
  const manga = await mangaOf(args);
  const { rowCount } = await pool.query(
    `DELETE FROM manga.manga_chapters WHERE "mangaId" = $1 AND number = $2 AND language = $3`,
    [manga.id, chapterNumber(args.number), languageOf(args.language)],
  );
  return { removed: rowCount };
};

const chapterVisible = async (args) => {
  const manga = await mangaOf(args);
  await pool.query(
    `UPDATE manga.manga_chapters SET visible = $3, "updatedAt" = now() WHERE "mangaId" = $1 AND number = $2 AND language = $4`,
    [manga.id, chapterNumber(args.number), Boolean(args.visible), languageOf(args.language)],
  );
  return { visible: Boolean(args.visible) };
};

// Cambio de idioma de un capitulo, en dos pasos alrededor de la copia en R2 que hace el uploader:
// `chapterLanguageCheck` comprueba (y si solo cambia el nombre, lo guarda) y `chapterLanguageApply` apunta la
// base a la carpeta nueva.
const languageChange = async (args) => {
  const manga = await mangaOf(args);
  const number = chapterNumber(args.number);
  const from = languageOf(args.language);
  const to = String(args.newLanguage ?? "").trim().toLowerCase();
  if (!CODE.test(to)) throw bad("Elige un idioma válido");
  const label = String(args.newLabel ?? "").trim().slice(0, 80) || null;

  const { rows } = await pool.query(`SELECT id FROM manga.manga_chapters WHERE "mangaId" = $1 AND number = $2 AND language = $3`, [manga.id, number, from]);
  if (!rows[0]) throw bad(`El capítulo ${args.number} no existe en ${from}`, 404);

  return { chapterId: rows[0].id, malId: int(args.malId, "malId"), number, from, to, label, mangaId: manga.id };
};

const chapterLanguageCheck = async (args) => {
  const change = await languageChange(args);

  if (change.to === change.from) {
    await pool.query(`UPDATE manga.manga_chapters SET "languageLabel" = $2, "updatedAt" = now() WHERE id = $1`, [change.chapterId, change.label]);
    return { same: true };
  }

  const taken = await pool.query(`SELECT 1 FROM manga.manga_chapters WHERE "mangaId" = $1 AND number = $2 AND language = $3`, [change.mangaId, change.number, change.to]);
  if (taken.rows.length) throw bad(`Ya existe el capítulo ${args.number} en ${change.to}: elimínalo antes o usa otro idioma`, 409);

  return { same: false };
};

const chapterLanguageApply = async (args) => {
  const change = await languageChange(args);
  if (change.to === change.from) return { applied: false };

  // `number` tal cual llega (como lo uso el uploader para la carpeta): 2.5 → "2_5".
  const oldPrefix = keyOf(change.malId, args.number, change.from);
  const newPrefix = keyOf(change.malId, args.number, change.to);

  await transaction(async (conn) => {
    await conn.query(`UPDATE manga.manga_chapters SET language = $2, "languageLabel" = $3, "updatedAt" = now() WHERE id = $1`, [change.chapterId, change.to, change.label]);
    await conn.query(`UPDATE manga.manga_pages SET url = replace(url, $2, $3) WHERE "chapterId" = $1`, [change.chapterId, `/${oldPrefix}`, `/${newPrefix}`]);
  });

  return { applied: true };
};

// Interruptor "Visible" del manga entero (los capitulos se ocultan uno a uno con chapterVisible).
const mangaVisible = async ({ malId, visible }) => {
  const id = int(malId, "malId");
  const { rows } = await pool.query(`UPDATE manga.manga_manga SET visible = $2, "updatedAt" = now() WHERE "malId" = $1 RETURNING visible`, [id, Boolean(visible)]);
  if (!rows[0]) throw bad(`El manga ${id} no está en la base`, 404);
  return { visible: rows[0].visible };
};

// Idioma principal del manga: el que se abre por defecto en la web (null: español o el primero que haya).
const mangaDefaultLanguage = async ({ malId, language }) => {
  const id = int(malId, "malId");
  const value = language ? languageOf(language) : null;
  const { rows } = await pool.query(`UPDATE manga.manga_manga SET "defaultLanguage" = $2, "updatedAt" = now() WHERE "malId" = $1 RETURNING "defaultLanguage"`, [id, value]);
  if (!rows[0]) throw bad(`El manga ${id} no está en la base`, 404);
  return { defaultLanguage: rows[0].defaultLanguage };
};

const LTR = new Set(["manhwa", "manhua", "oel"]);
const ADULT_GENRES = new Set([12, 49]);

// Ficha de un manga desde MyAnimeList (Jikan) con sus generos.
const mangaImport = async ({ malId }) => {
  const id = checkMalId(malId);

  const p = (await jikan(`/manga/${id}/full`))?.data;
  if (!p) throw bad(`MyAnimeList no tiene un manga con el ID ${id}`, 404);

  const genres = [...(p.genres ?? []), ...(p.themes ?? []), ...(p.explicit_genres ?? []), ...(p.demographics ?? [])];
  const type = String(p.type ?? "").toLowerCase();

  const row = {
    malId: p.mal_id,
    title: p.title,
    titleEnglish: p.title_english ?? null,
    titleJapanese: p.title_japanese ?? null,
    slug: `${slugify(p.title)}-${p.mal_id}`,
    synopsis: p.synopsis ?? null,
    type: p.type ?? null,
    status: p.status ?? null,
    volumes: p.volumes ?? null,
    chaptersCount: p.chapters ?? null,
    authors: JSON.stringify((p.authors ?? []).map(({ mal_id, name }) => ({ id: mal_id, name, role: null }))),
    serialization: JSON.stringify((p.serializations ?? []).map(({ mal_id, name }) => ({ id: mal_id, name }))),
    adult: (p.explicit_genres ?? []).length > 0 || genres.some((g) => ADULT_GENRES.has(g.mal_id)),
    score: p.score ?? null,
    rank: p.rank ?? null,
    popularity: p.popularity ?? null,
    members: p.members ?? null,
    scoredBy: p.scored_by ?? null,
    year: p.published?.prop?.from?.year ?? null,
    publishedFrom: date(p.published?.from),
    publishedTo: date(p.published?.to),
    image: p.images?.webp?.large_image_url ?? p.images?.jpg?.large_image_url ?? null,
    titles: JSON.stringify((p.titles ?? []).map(({ type: t, title }) => ({ type: t, title }))),
    readingDirection: LTR.has(type) ? "ltr" : "rtl",
  };

  const cols = Object.keys(row);
  // El sentido de lectura y la visibilidad solo se fijan al crear: reimportar no pisa lo corregido a mano.
  const update = cols.filter((c) => !["malId", "readingDirection"].includes(c)).map((c) => `"${c}" = EXCLUDED."${c}"`).join(", ");

  return transaction(async (conn) => {
    const { rows } = await conn.query(
      `INSERT INTO manga.manga_manga (${cols.map((c) => `"${c}"`).join(", ")}, "syncedAt", visible, "createdAt", "updatedAt")
       VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}, now(), true, now(), now())
       ON CONFLICT ("malId") DO UPDATE SET ${update}, "syncedAt" = now(), "updatedAt" = now()
       RETURNING id, title, (xmax = 0) AS created`,
      cols.map((c) => row[c]),
    );

    const manga = rows[0];

    for (const g of genres) {
      await conn.query(`INSERT INTO manga.manga_genres ("malId", name, slug, "createdAt", "updatedAt") VALUES ($1, $2, $3, now(), now()) ON CONFLICT DO NOTHING`, [g.mal_id, g.name, slugify(g.name)]);
    }

    if (genres.length) {
      const { rows: found } = await conn.query(`SELECT id FROM manga.manga_genres WHERE "malId" = ANY($1)`, [genres.map((g) => g.mal_id)]);
      await conn.query(`DELETE FROM manga.manga_manga_genres WHERE "mangaId" = $1`, [manga.id]);
      for (const g of found) await conn.query(`INSERT INTO manga.manga_manga_genres ("mangaId", "genreId") VALUES ($1, $2)`, [manga.id, g.id]);
    }

    return { malId: id, title: manga.title, created: manga.created, genres: genres.length };
  });
};

// ─── Registro ────────────────────────────────────────────────────────────────
// `write`: cambia la base, y queda en el registro de acciones quien lo hizo.

const OPS = {
  // Anime: episodio
  episodeLocate: { run: episodeLocate },
  episodeNumbers: { run: episodeNumbers },
  episodeState: { run: episodeState },
  episodeRegister: { run: episodeRegister, write: true },
  segmentsSave: { run: segmentsSave, write: true },
  // Anime: subtitulos
  subtitleReplace: { run: subtitleReplace, write: true },
  subtitleUpdate: { run: subtitleUpdate, write: true },
  subtitleUpdateMatching: { run: subtitleUpdateMatching, write: true },
  subtitleDelete: { run: subtitleDelete, write: true },
  subtitleGet: { run: subtitleGet },
  subtitleTouch: { run: subtitleTouch, write: true },
  subtitlesActive: { run: subtitlesActive },
  // Anime: fuentes, marcas y datos
  sourceDelete: { run: sourceDelete, write: true },
  segmentWrite: { run: segmentWrite, write: true },
  segmentDelete: { run: segmentDelete, write: true },
  segmentsOf: { run: segmentsOf },
  segmentsMove: { run: segmentsMove, write: true },
  episodeUpdate: { run: episodeUpdate, write: true },
  animeFlags: { run: animeFlags, write: true },
  episodeCreate: { run: episodeCreate, write: true },
  episodeDelete: { run: episodeDelete, write: true },
  // Anime: sincronizacion
  animeOf: { run: animeOf },
  animeImport: { run: animeImport, write: true },
  episodesSync: { run: episodesSync, write: true },
  thumbnailsSave: { run: thumbnailsSave, write: true },
  episodesBrief: { run: episodesBrief },
  // Manga
  mangaOf: { run: mangaOf },
  chapterPageUrls: { run: chapterPageUrls },
  chapterPublish: { run: chapterPublish, write: true },
  chapterRemove: { run: chapterRemove, write: true },
  chapterVisible: { run: chapterVisible, write: true },
  chapterLanguageCheck: { run: chapterLanguageCheck, write: true },
  chapterLanguageApply: { run: chapterLanguageApply, write: true },
  mangaVisible: { run: mangaVisible, write: true },
  mangaDefaultLanguage: { run: mangaDefaultLanguage, write: true },
  mangaImport: { run: mangaImport, write: true },
};

module.exports = { OPS, keyOf };
