const { db } = require("../../database/config");

// Lecturas del uploader (zenkai_uploader): catalogo, fichas, estadisticas y pendientes, con las mismas consultas
// que usaba la aplicacion cuando se conectaba directo a la base, para que las respuestas tengan la misma forma.
// El uploader ya no recibe la conexion: pide esto a la API (routes/admin/uploader.routes.js).

// Adaptador con la forma de pg (`pool.query(sql, [params])` → `{ rows }`) sobre la conexion del backend, para
// reutilizar las consultas tal cual ($1, $2... como parametros enlazados).
const pool = {
  query: async (sql, params = []) => ({ rows: await db.query(sql, { bind: params, type: db.QueryTypes.SELECT }) }),
};

// ─── Anime ───

const test = async (pool) => {
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM anime.anime_anime)::int AS animes, (SELECT count(*) FROM anime.anime_episodes)::int AS episodes`,
  );
  return rows[0];
};

const searchAnime = async (pool, text) => {
  const q = String(text ?? "").trim();
  if (!q) return [];

  const numeric = /^\d+$/.test(q);
  const { rows } = await pool.query(
    `SELECT a."malId", a.title, a."titleEnglish", COALESCE(a."titleJapanese", a.title) AS original, a.type, a.year, a."episodesCount"
       FROM anime.anime_anime a
      WHERE ($2::boolean AND a."malId" = $3) OR a.title ILIKE $1 OR a."titleEnglish" ILIKE $1 OR a."titleJapanese" ILIKE $1
      ORDER BY a.popularity ASC NULLS LAST, a.title
      LIMIT 15`,
    [`%${q}%`, numeric, numeric ? Number(q) : 0],
  );
  return rows;
};

// Episodios de un anime y si ya tienen video publicado: es el seguimiento que se ve en la app.
const episodesOf = async (pool, malId) => {
  const { rows } = await pool.query(
    `SELECT a.title, a."titleEnglish", COALESCE(a."titleJapanese", a.title) AS original, e.number, e.title AS "episodeTitle",
            EXISTS (SELECT 1 FROM anime.anime_sources s WHERE s."episodeId" = e.id AND s.active) AS published
       FROM anime.anime_anime a
       LEFT JOIN anime.anime_episodes e ON e."animeId" = a.id
      WHERE a."malId" = $1
      ORDER BY e.number`,
    [malId],
  );

  if (!rows.length) return null;
  return { title: rows[0].title, original: rows[0].original, episodes: rows.filter((r) => r.number !== null) };
};

const RANGES = [7, 30, 90];
const LIST_SIZE = 30;

// Una fila por dia del rango (los dias sin datos salen a 0, para que la grafica no tenga huecos).
const perDay = (pool, days, table, column) => pool.query(
  `SELECT to_char(d::date, 'YYYY-MM-DD') AS day, COUNT(t.id)::int AS value
     FROM generate_series(current_date - ($1::int - 1) * INTERVAL '1 day', current_date, INTERVAL '1 day') AS d
     LEFT JOIN ${table} t ON t."${column}"::date = d::date
    GROUP BY d ORDER BY d`,
  [days],
).then((r) => r.rows);

// Registros y visualizaciones por dia. Una "visualizacion" es la primera vez que una cuenta abre un
// episodio (el historial guarda una fila por cuenta y episodio, no por reproduccion).
const activity = async (pool, requested) => {
  const days = RANGES.includes(Number(requested)) ? Number(requested) : 30;

  const [registrations, views, viewers, totals, top] = await Promise.all([
    perDay(pool, days, "accounts.accounts_accounts", "createdAt"),
    perDay(pool, days, "library.library_history", "createdAt"),
    pool.query(
      `SELECT to_char(d::date, 'YYYY-MM-DD') AS day, COUNT(DISTINCT t."accountId")::int AS value
         FROM generate_series(current_date - ($1::int - 1) * INTERVAL '1 day', current_date, INTERVAL '1 day') AS d
         LEFT JOIN library.library_history t ON t."updatedAt"::date = d::date
        GROUP BY d ORDER BY d`,
      [days],
    ).then((r) => r.rows),
    pool.query(
      `SELECT (SELECT COUNT(*) FROM accounts.accounts_accounts)::int AS accounts,
              (SELECT COUNT(*) FROM library.library_history)::int AS views,
              (SELECT COUNT(*) FROM library.library_history WHERE completed)::int AS completed,
              (SELECT COUNT(DISTINCT "accountId") FROM library.library_history WHERE "updatedAt" >= now() - ($1::int * INTERVAL '1 day'))::int AS viewers`,
      [days],
    ).then((r) => r.rows[0]),
    pool.query(
      `SELECT a."malId" AS "malId", a.title, COUNT(*)::int AS views
         FROM library.library_history h
         JOIN anime.anime_anime a ON a.id = h."animeId"
        WHERE h."createdAt" >= current_date - ($1::int - 1) * INTERVAL '1 day'
        GROUP BY a.id ORDER BY views DESC, a.title LIMIT 8`,
      [days],
    ).then((r) => r.rows),
  ]);

  return { days, registrations, views, viewers, totals, top };
};

// "Episodio listo" = visible y con al menos una fuente activa; un titulo esta completo cuando lo
// reproducible alcanza lo que dice MAL (o las filas que haya, si son mas).
const CATALOG = `
  WITH per AS (
    SELECT a.id, a."malId", a.title, a."titleEnglish", a.type, a.year, a.status, a.popularity, a.score,
           GREATEST(COALESCE(a."episodesCount", 0), COALESCE(e.total, 0)) AS total,
           COALESCE(e.playable, 0) AS playable
      FROM anime.anime_anime a
      LEFT JOIN (
        SELECT e."animeId",
               COUNT(*) AS total,
               COUNT(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM anime.anime_sources s WHERE s."episodeId" = e.id AND s.active = true
               )) AS playable
          FROM anime.anime_episodes e WHERE e.visible = true GROUP BY e."animeId"
      ) e ON e."animeId" = a.id
     WHERE a.visible = true
  )`;

const catalogStats = async (pool) => {
  const [counts, partial, missing] = await Promise.all([
    pool.query(
      `${CATALOG}
       SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE playable > 0 AND playable >= total)::int AS complete,
              COUNT(*) FILTER (WHERE playable > 0 AND playable < total)::int AS partial,
              COUNT(*) FILTER (WHERE playable = 0)::int AS none,
              COALESCE(SUM(playable), 0)::int AS episodes
         FROM per`,
    ).then((r) => r.rows[0]),
    pool.query(
      `${CATALOG}
       SELECT "malId", title, playable::int, total::int FROM per
        WHERE playable > 0 AND playable < total
        ORDER BY (playable::float / NULLIF(total, 0)) DESC, popularity ASC NULLS LAST LIMIT $1`,
      [LIST_SIZE],
    ).then((r) => r.rows),
    // Los mas populares sin nada que ver: lo que mas conviene subir primero.
    pool.query(
      `${CATALOG}
       SELECT "malId", title, total::int FROM per
        WHERE playable = 0 ORDER BY popularity ASC NULLS LAST LIMIT $1`,
      [LIST_SIZE],
    ).then((r) => r.rows),
  ]);

  return { ...counts, partialList: partial, missingList: missing };
};

// Series en emision que ya se estan cubriendo (tienen algun video) y a las que les faltan episodios,
// hayan salido ya o no. Primero las que tienen episodios estrenados sin video (con su atraso) y luego
// las que solo les quedan por emitir.
// El dia del estreno no es atraso (la fecha llega sin hora y el episodio tarda en estar listo).
// MyAnimeList suele listar los episodios de la temporada en curso sin fecha: en ese caso se estima
// semanal desde el estreno de la serie (episodio 1 = estreno, cada siguiente +7 dias).
const AIRS_ON = `COALESCE(e.aired::date, a."airedFrom"::date + (e.number - 1) * 7)`;
const OUT = `${AIRS_ON} <= current_date`;
const pending = (pool) => pool.query(
  `SELECT a."malId", a.title, a."titleEnglish",
          COUNT(*)::int AS missing,
          (SELECT COUNT(*) FROM anime.anime_episodes x WHERE x."animeId" = a.id AND x.visible = true
              AND EXISTS (SELECT 1 FROM anime.anime_sources sx WHERE sx."episodeId" = x.id AND sx.active = true))::int AS playable,
          GREATEST(COALESCE(a."episodesCount", 0), (SELECT COUNT(*) FROM anime.anime_episodes x WHERE x."animeId" = a.id AND x.visible = true))::int AS total,
          MIN(e.number)::int AS "firstNumber",
          MAX(e.number)::int AS "lastNumber",
          (COUNT(*) FILTER (WHERE ${OUT}))::int AS released,
          to_char(MIN(${AIRS_ON}) FILTER (WHERE ${OUT}), 'YYYY-MM-DD') AS since,
          (current_date - MIN(${AIRS_ON}) FILTER (WHERE ${OUT}))::int AS "daysLate"
     FROM anime.anime_anime a
     JOIN anime.anime_episodes e ON e."animeId" = a.id AND e.visible = true
    WHERE a.visible = true
      AND a.status ILIKE '%currently airing%'
      AND NOT EXISTS (SELECT 1 FROM anime.anime_sources s WHERE s."episodeId" = e.id AND s.active = true)
      AND EXISTS (
        SELECT 1 FROM anime.anime_episodes e2
          JOIN anime.anime_sources s2 ON s2."episodeId" = e2.id AND s2.active = true
         WHERE e2."animeId" = a.id AND e2.visible = true
      )
    GROUP BY a.id, a."malId", a.title, a."titleEnglish", a."episodesCount"
    ORDER BY (COUNT(*) FILTER (WHERE ${OUT})) = 0, MIN(${AIRS_ON}) FILTER (WHERE ${OUT}) ASC, a.title ASC
    LIMIT 100`,
).then((r) => r.rows);

// Series ya finalizadas que quedaron a medias: igual que "Parciales" del catalogo (algo reproducible
// pero menos de lo que dice MAL), solo que limitado a las que ya terminaron de emitirse. Primero las
// que estan mas cerca de completarse.
const pendingFinished = (pool) => pool.query(
  `${CATALOG}
   SELECT "malId", title, "titleEnglish", playable::int, total::int, (total - playable)::int AS missing FROM per
    WHERE playable > 0 AND playable < total AND status ILIKE '%finished%'
    ORDER BY (playable::float / NULLIF(total, 0)) DESC, popularity ASC NULLS LAST, title ASC
    LIMIT 100`,
).then((r) => r.rows);

const FILTERS = {
  all: "TRUE",
  complete: "playable > 0 AND playable >= total",
  partial: "playable > 0 AND playable < total",
  none: "playable = 0",
};

const ORDERS = {
  popularity: "popularity ASC NULLS LAST, title",
  title: "title ASC",
  score: "score DESC NULLS LAST, title",
  playable: "playable DESC, title",
};

// Lista paginada del catalogo con cuantos episodios estan listos.
const catalog = async (pool, { q = "", status = "all", order = "popularity", page = 1, size = 25 } = {}) => {
  const limit = Math.min(100, Math.max(1, Number(size) || 25));
  const offset = (Math.max(1, Number(page) || 1) - 1) * limit;
  const text = String(q).trim();
  const numeric = /^\d+$/.test(text);

  const { rows } = await pool.query(
    `${CATALOG}
     SELECT *, COUNT(*) OVER()::int AS count FROM per
      WHERE ${FILTERS[status] ?? FILTERS.all}
        AND ($1 = '' OR title ILIKE '%' || $1 || '%' OR "titleEnglish" ILIKE '%' || $1 || '%' OR ($2::boolean AND "malId" = $3))
      ORDER BY ${ORDERS[order] ?? ORDERS.popularity}
      LIMIT $4 OFFSET $5`,
    [text, numeric, numeric ? Number(text) : 0, limit, offset],
  );

  return {
    rows: rows.map(({ id, count, ...row }) => ({ ...row, playable: Number(row.playable), total: Number(row.total) })),
    count: rows[0]?.count ?? 0,
    page: Math.max(1, Number(page) || 1),
    size: limit,
  };
};

// Un anime con sus episodios y lo que tiene cada uno (fuentes, idiomas, subtitulos, miniatura).
const animeDetail = async (pool, malId) => {
  const head = await pool.query(
    `SELECT a.id, a."malId", a.title, a."titleEnglish", a."titleJapanese", a.type, a.year, a.status, a.score, a."episodesCount", a.visible, a.featured, a.image
       FROM anime.anime_anime a WHERE a."malId" = $1`,
    [malId],
  );
  if (!head.rows[0]) return null;

  const { id, ...anime } = head.rows[0];

  const { rows } = await pool.query(
    `SELECT e.number, e.title, to_char(e.aired::date, 'YYYY-MM-DD') AS aired, e.visible, e.filler, e.recap, e.edited,
            (SELECT COUNT(*)::int FROM anime.anime_sources s WHERE s."episodeId" = e.id AND s.active) AS sources,
            (SELECT string_agg(DISTINCT s.language::text, ',') FROM anime.anime_sources s WHERE s."episodeId" = e.id AND s.active) AS languages,
            (SELECT COUNT(*)::int FROM anime.anime_subtitles t WHERE t."episodeId" = e.id AND t.active) AS subtitles,
            (SELECT json_agg(json_build_object('lang', t.language, 'label', t.label, 'default', t."default") ORDER BY t."default" DESC, t.language)
               FROM anime.anime_subtitles t WHERE t."episodeId" = e.id AND t.active) AS subs,
            (e.thumbnail IS NOT NULL) AS thumbnail
       FROM anime.anime_episodes e WHERE e."animeId" = $1 ORDER BY e.number`,
    [id],
  );

  return { anime, episodes: rows };
};

// Lo que necesita el reproductor de un episodio: sus fuentes y subtitulos activos y sus marcas de intro/ending.
const playback = async (pool, { malId, number }) => {
  const { rows } = await pool.query(
    `SELECT e.id FROM anime.anime_episodes e JOIN anime.anime_anime a ON a.id = e."animeId" WHERE a."malId" = $1 AND e.number = $2`,
    [Number(malId), Number(number)],
  );
  if (!rows[0]) throw new Error("El episodio ya no existe");

  const sources = await pool.query(`SELECT server, url, type, language::text AS language FROM anime.anime_sources WHERE "episodeId" = $1 AND active ORDER BY id`, [rows[0].id]);
  const subs = await pool.query(`SELECT id, language, label, url, "default" FROM anime.anime_subtitles WHERE "episodeId" = $1 AND active ORDER BY "default" DESC, language`, [rows[0].id]);

  const segments = await pool.query(`SELECT type, start, "end" FROM anime.anime_segments WHERE "episodeId" = $1 ORDER BY start`, [rows[0].id]);

  return { sources: sources.rows, subs: subs.rows, segments: segments.rows };
};

// Fuentes HLS activas de cada episodio de un anime: el uploader lee los manifiestos para mostrar audios y alto.
const hlsSources = async (pool, malId) => {
  const { rows } = await pool.query(
    `SELECT e.number, s.url FROM anime.anime_episodes e
       JOIN anime.anime_anime a ON a.id = e."animeId"
       JOIN anime.anime_sources s ON s."episodeId" = e.id AND s.active AND s.type = 'hls'
      WHERE a."malId" = $1 ORDER BY e.number`,
    [malId],
  );
  return rows;
};

// Titulos de las obras que ocupan espacio en el bucket (anime y manga por su malId).
const titlesOf = async (pool, { anime = [], manga = [] }) => {
  const [a, m] = await Promise.all([
    anime.length ? pool.query(`SELECT "malId", title FROM anime.anime_anime WHERE "malId" = ANY($1::int[])`, [anime]) : { rows: [] },
    manga.length ? pool.query(`SELECT "malId", title FROM manga.manga_manga WHERE "malId" = ANY($1::int[])`, [manga]) : { rows: [] },
  ]);
  return { anime: Object.fromEntries(a.rows.map((r) => [r.malId, r.title])), manga: Object.fromEntries(m.rows.map((r) => [r.malId, r.title])) };
};

// ─── Manga ───

const wrap = async (fn) => {
  try {
    return await fn();
  } catch (err) {
    if (["42P01", "3F000"].includes(err.code)) throw new Error("La base no tiene las tablas de manga");
    throw err;
  }
};

const searchManga = (pool, text) => wrap(async () => {
  const q = String(text ?? "").trim();
  if (!q) return [];

  const numeric = /^\d+$/.test(q);
  const { rows } = await pool.query(
    `SELECT m."malId", m.title, m."titleEnglish", COALESCE(m."titleJapanese", m.title) AS original, m.type, m.year, m."chaptersCount", m.image, m.adult,
            (SELECT count(DISTINCT c.number)::int FROM manga.manga_chapters c WHERE c."mangaId" = m.id AND c.visible) AS published
       FROM manga.manga_manga m
      WHERE ($2::boolean AND m."malId" = $3) OR m.title ILIKE $1 OR m."titleEnglish" ILIKE $1 OR m."titleJapanese" ILIKE $1
      ORDER BY m.popularity ASC NULLS LAST, m.title
      LIMIT 15`,
    [`%${q}%`, numeric, numeric ? Number(q) : 0],
  );
  return rows;
});

// Pendientes de manga, con los mismos criterios que los de anime: en publicacion o finalizados, con algo
// publicado y capitulos por subir. MyAnimeList no da fecha por capitulo, asi que no hay atraso. Se cuenta igual que
// "Completo" en el catalogo: faltan los capitulos que declara MyAnimeList menos los publicados (distintos numeros), sin
// importar como se numeren (extras como 0, 0.1 o 39.1 cuentan); si no declara total no se sabe.
const pendingManga = (pool) => wrap(async () => {
  const { rows } = await pool.query(
    `WITH per AS (
       SELECT m."malId", m.title, m."titleEnglish", m.status, m."chaptersCount", m.popularity,
              (SELECT count(DISTINCT c.number)::int FROM manga.manga_chapters c WHERE c."mangaId" = m.id AND c.visible) AS published
         FROM manga.manga_manga m
        WHERE m.visible = true
     )
     SELECT *, "chaptersCount" - published AS missing, CASE WHEN status ILIKE '%publishing%' THEN 'airing' ELSE 'finished' END AS section FROM per
      WHERE published > 0 AND "chaptersCount" > published AND (status ILIKE '%publishing%' OR status ILIKE '%finished%')
      ORDER BY (published::float / NULLIF("chaptersCount", 0)) DESC, popularity ASC NULLS LAST, title ASC
      LIMIT 200`,
  );
  return { airing: rows.filter((r) => r.section === "airing"), finished: rows.filter((r) => r.section === "finished") };
});

const MANGA_STATUS = {
  all: "TRUE",
  // Completo: hay tantos capitulos publicados como declara MyAnimeList (si no lo declara, no se puede saber).
  complete: `published > 0 AND "chaptersCount" IS NOT NULL AND published >= "chaptersCount"`,
  partial: `published > 0 AND ("chaptersCount" IS NULL OR published < "chaptersCount")`,
  none: "published = 0",
};

const MANGA_ORDERS = {
  popularity: "popularity ASC NULLS LAST, title",
  title: "title",
  score: "score DESC NULLS LAST, title",
  chapters: "published DESC, title",
};

// Lista paginada del catalogo de manga con cuantos capitulos hay publicados (visibles) y cuantos en total.
const catalogManga = (pool, { q = "", status = "all", order = "popularity", page = 1, size = 25 } = {}) => wrap(async () => {
  const limit = Math.min(100, Math.max(1, Number(size) || 25));
  const offset = (Math.max(1, Number(page) || 1) - 1) * limit;
  const text = String(q).trim();
  const numeric = /^\d+$/.test(text);

  const { rows } = await pool.query(
    `WITH per AS (
       SELECT m."malId", m.title, m."titleEnglish", COALESCE(m."titleJapanese", m.title) AS original, m.type, m.year, m.status, m."chaptersCount", m.score, m.popularity, m.adult, m.visible,
              (SELECT count(DISTINCT c.number)::int FROM manga.manga_chapters c WHERE c."mangaId" = m.id AND c.visible) AS published,
              (SELECT count(DISTINCT c.number)::int FROM manga.manga_chapters c WHERE c."mangaId" = m.id) AS total
         FROM manga.manga_manga m
     )
     SELECT *, COUNT(*) OVER()::int AS count FROM per
      WHERE ${MANGA_STATUS[status] ?? MANGA_STATUS.all}
        AND ($1 = '' OR title ILIKE '%' || $1 || '%' OR "titleEnglish" ILIKE '%' || $1 || '%' OR ($2::boolean AND "malId" = $3))
      ORDER BY ${MANGA_ORDERS[order] ?? MANGA_ORDERS.popularity}
      LIMIT $4 OFFSET $5`,
    [text, numeric, numeric ? Number(text) : 0, limit, offset],
  );

  return {
    rows: rows.map(({ count, ...row }) => row),
    count: rows[0]?.count ?? 0,
    page: Math.max(1, Number(page) || 1),
    size: limit,
  };
});

const DEFAULT_LANGUAGE = "es";
const languageOf = (value) => {
  const code = String(value ?? "").trim().toLowerCase();
  return /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(code) ? code : DEFAULT_LANGUAGE;
};

const chaptersOf = (pool, malId) => wrap(async () => {
  const has = true;
  const lang = has ? `c.language` : `'${DEFAULT_LANGUAGE}'::text`;
  const label = has ? `c."languageLabel"` : `NULL::text`;
  const { rows } = await pool.query(
    `SELECT c.id, c.number, ${lang} AS language, ${label} AS "languageLabel", c.title, c.volume, c."pageCount", c.visible, c."publishedAt", c."earlyUntil"
       FROM manga.manga_chapters c JOIN manga.manga_manga m ON m.id = c."mangaId"
      WHERE m."malId" = $1 ORDER BY c.number, ${lang}`,
    [malId],
  );
  return rows;
});

// Paginas publicadas de un capitulo (para leerlo en la app), en el idioma pedido.
const readPages = (pool, { malId, number, language }) => wrap(async () => {
  const has = true;
  const { rows } = await pool.query(
    `SELECT p.number, p.url, p.width, p.height
       FROM manga.manga_pages p
       JOIN manga.manga_chapters c ON c.id = p."chapterId"
       JOIN manga.manga_manga m ON m.id = c."mangaId"
      WHERE m."malId" = $1 AND c.number = $2 ${has ? `AND c.language = $3` : ""}
      ORDER BY p.number`,
    has ? [malId, number, languageOf(language)] : [malId, number],
  );
  return rows;
});

// Un manga con sus capitulos publicados (la ficha del catalogo).
const detailOf = (pool, malId) => wrap(async () => {
  const principal = true ? `m."defaultLanguage"` : `NULL::text`;
  const head = await pool.query(
    `SELECT m."malId", m.title, m."titleEnglish", m."titleJapanese", m.type, m.year, m.status, m.score, m."chaptersCount", m.visible, m.image, m."readingDirection", ${principal} AS "defaultLanguage"
       FROM manga.manga_manga m WHERE m."malId" = $1`,
    [malId],
  );
  if (!head.rows[0]) return null;
  return { manga: head.rows[0], chapters: await chaptersOf(pool, malId) };
});


const bound = (fn) => (...args) => fn(pool, ...args);

module.exports = {
  test: bound(test),
  searchAnime: bound(searchAnime),
  episodesOf: bound(episodesOf),
  activity: bound(activity),
  catalogStats: bound(catalogStats),
  pending: bound(pending),
  pendingFinished: bound(pendingFinished),
  catalog: bound(catalog),
  animeDetail: bound(animeDetail),
  playback: bound(playback),
  hlsSources: bound(hlsSources),
  titlesOf: bound(titlesOf),
  searchManga: bound(searchManga),
  pendingManga: bound(pendingManga),
  catalogManga: bound(catalogManga),
  chaptersOf: bound(chaptersOf),
  readPages: bound(readPages),
  detailOf: bound(detailOf),
};
