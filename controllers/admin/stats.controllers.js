const { db } = require("../../database/config");
const catchAsync = require("../../utils/catchAsync");

const RANGES = [7, 30, 90];
const LIST_SIZE = 30;

const select = (sql, replacements = {}) => db.query(sql, { replacements, type: db.QueryTypes.SELECT });

// Una fila por dia del rango (los dias sin datos salen a 0, para que la grafica no tenga huecos).
const perDay = (days, table, column, extra = "") => select(
  `SELECT to_char(d::date, 'YYYY-MM-DD') AS day, COUNT(t.id)::int AS value
     FROM generate_series(current_date - (:days - 1) * INTERVAL '1 day', current_date, INTERVAL '1 day') AS d
     LEFT JOIN ${table} t ON t."${column}"::date = d::date ${extra}
    GROUP BY d ORDER BY d`,
  { days },
);

// Actividad de los usuarios: registros y visualizaciones por dia. Una "visualizacion" es la primera vez
// que una cuenta abre un episodio (el historial guarda una fila por cuenta y episodio, no por reproduccion).
exports.activity = catchAsync(async (req, res) => {
  const requested = Number(req.query.days);
  const days = RANGES.includes(requested) ? requested : 30;

  const [registrations, views, viewers, totals, top] = await Promise.all([
    perDay(days, "accounts.accounts_accounts", "createdAt"),
    perDay(days, "library.library_history", "createdAt"),
    select(
      `SELECT to_char(d::date, 'YYYY-MM-DD') AS day, COUNT(DISTINCT t."accountId")::int AS value
         FROM generate_series(current_date - (:days - 1) * INTERVAL '1 day', current_date, INTERVAL '1 day') AS d
         LEFT JOIN library.library_history t ON t."updatedAt"::date = d::date
        GROUP BY d ORDER BY d`,
      { days },
    ),
    select(
      `SELECT (SELECT COUNT(*) FROM accounts.accounts_accounts)::int AS accounts,
              (SELECT COUNT(*) FROM library.library_history)::int AS views,
              (SELECT COUNT(*) FROM library.library_history WHERE completed)::int AS completed,
              (SELECT COUNT(DISTINCT "accountId") FROM library.library_history WHERE "updatedAt" >= now() - (:days * INTERVAL '1 day'))::int AS viewers`,
      { days },
    ),
    select(
      `SELECT a."malId" AS "malId", a.title, COUNT(*)::int AS views
         FROM library.library_history h
         JOIN anime.anime_anime a ON a.id = h."animeId"
        WHERE h."createdAt" >= current_date - (:days - 1) * INTERVAL '1 day'
        GROUP BY a.id ORDER BY views DESC, a.title LIMIT 8`,
      { days },
    ),
  ]);

  return res.status(200).send({ days, registrations, views, viewers, totals: totals[0], top });
});

// Que titulos se pueden ver y cuales no. "Episodio listo" = visible y con al menos una fuente activa; un
// titulo esta completo cuando lo reproducible alcanza lo que dice MAL (o las filas que haya, si son mas).
const CATALOG = `
  WITH per AS (
    SELECT a.id, a."malId", a.title, a.popularity,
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

exports.catalog = catchAsync(async (_, res) => {
  const [counts, partial, missing] = await Promise.all([
    select(
      `${CATALOG}
       SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE playable > 0 AND playable >= total)::int AS complete,
              COUNT(*) FILTER (WHERE playable > 0 AND playable < total)::int AS partial,
              COUNT(*) FILTER (WHERE playable = 0)::int AS none,
              COALESCE(SUM(playable), 0)::int AS episodes
         FROM per`,
    ),
    select(
      `${CATALOG}
       SELECT "malId", title, playable::int, total::int FROM per
        WHERE playable > 0 AND playable < total
        ORDER BY (playable::float / NULLIF(total, 0)) DESC, popularity ASC NULLS LAST LIMIT :size`,
      { size: LIST_SIZE },
    ),
    // Los mas populares sin nada que ver: lo que mas conviene subir primero.
    select(
      `${CATALOG}
       SELECT "malId", title, total::int FROM per
        WHERE playable = 0 ORDER BY popularity ASC NULLS LAST LIMIT :size`,
      { size: LIST_SIZE },
    ),
  ]);

  return res.status(200).send({ ...counts[0], partialList: partial, missingList: missing });
});
