const { db } = require("../../database/config");
const App = require("../../models/app.models");
const Anime = require("../../models/anime.models");
const Library = require("../../models/library.models");
const availability = require("./availability.service");

// Estado automatico de las listas (anime y manga): el sistema lo decide segun lo que se ve o se lee.
//   Planeado   → al añadir a la lista (lo hace el controlador).
//   Viendo/Leyendo → al reproducir o leer algo de la obra.
//   Completado → obra finalizada y todo visto/leido.
//   En pausa / Abandonado → sin actividad durante los plazos de Ajustes (list_pause_days / list_drop_days).

const PAUSE_FALLBACK = 30;
const DROP_FALLBACK = 90;

const idleDays = async () => {
  const rows = await App.Config.findAll({ where: { key: ["list_pause_days", "list_drop_days"] }, attributes: ["key", "value"], raw: true });
  const value = (key) => Number(rows.find((row) => row.key === key)?.value);
  const pause = Math.max(1, Math.floor(value("list_pause_days")) || PAUSE_FALLBACK);
  const drop = Math.max(pause + 1, Math.floor(value("list_drop_days")) || DROP_FALLBACK);
  return { pause, drop };
};

// Al ver un episodio: la entrada de la lista (si existe) pasa a "Viendo" o, si ya se vio todo y el anime termino, a "Completado".
// Se llama cada pocos segundos mientras se reproduce: sin cambios que hacer solo cuesta una consulta por indice.
const syncAnime = async ({ profile, animeId, completed = false }) => {
  const entry = await Library.Watchlist.findOne({ where: { profileId: profile.id, animeId } });
  if (!entry || (entry.status === "watching" && !completed)) return entry;

  const anime = await Anime.Anime.findByPk(animeId, { attributes: ["id", "status"] });

  let status = "watching";

  if (completed && /finished/i.test(anime?.status ?? "")) {
    const [{ total, complete }] = await availability.stats([anime.id]);

    if (complete && total > 0) {
      const done = await Library.History.findAll({
        where: { profileId: profile.id, animeId: anime.id, completed: true },
        include: [{ model: Anime.Episode, as: "episode", attributes: ["id"], where: { visible: true }, required: true }],
        attributes: ["id", "episodeId"],
      });

      if (new Set(done.map((row) => row.episodeId)).size >= total) status = "completed";
    }
  }

  if (entry.status !== status) await entry.update({ status });
  return entry;
};

const SOURCES = [
  { list: "library.library_watchlist", active: "watching", history: "library.library_history", key: "animeId" },
  { list: "library.library_manga_list", active: "reading", history: "library.library_manga_history", key: "mangaId" },
];

// La ultima actividad es la lectura/vista mas reciente del historial; sin historial cuenta la fecha de la lista.
const move = async (source, from, to, days) => {
  const last = `GREATEST(l."updatedAt", COALESCE((SELECT max(h."updatedAt") FROM ${source.history} h WHERE h."profileId" = l."profileId" AND h."${source.key}" = l."${source.key}"), l."updatedAt"))`;
  const [, meta] = await db.query(
    `UPDATE ${source.list} l SET status = :to, "updatedAt" = now() WHERE l.status = :from AND ${last} < now() - make_interval(days => :days)`,
    { replacements: { from, to, days } },
  );
  return meta?.rowCount ?? 0;
};

// Primero abandonar (lo que ya estaba en pausa) y luego pausar: una obra no salta dos estados en una pasada.
const idle = async () => {
  const { pause, drop } = await idleDays();
  let paused = 0;
  let dropped = 0;

  for (const source of SOURCES) {
    dropped += await move(source, "on_hold", "dropped", drop);
    paused += await move(source, source.active, "on_hold", pause);
  }

  return { paused, dropped, pauseDays: pause, dropDays: drop };
};

module.exports = { syncAnime, idle, idleDays };
