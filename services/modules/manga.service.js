const { Op } = require("sequelize");
const Manga = require("../../models/manga.models");
const Library = require("../../models/library.models");
const mal = require("./mal.service");
const entitlements = require("./entitlements.service");
const AppError = require("../../utils/appError");
const syslog = require("../../utils/syslog.util");
const { fromMal, genresFromMal } = require("../../utils/manga.util");

// Campos que una resincronizacion sobrescribe. No incluye lo que gestiona el panel (`visible`) ni el
// sentido de lectura, que se puede corregir a mano.
const UPDATABLE = [
  "title", "titleEnglish", "titleJapanese", "slug", "synopsis", "type", "status", "volumes",
  "chaptersCount", "authors", "serialization", "adult", "rating", "score", "rank", "popularity", "members",
  "scoredBy", "year", "publishedFrom", "publishedTo", "image", "titles", "syncedAt",
];

// ─── Catalogo (espejo de MyAnimeList) ────────────────────────────────────────

const persistGenres = async (items) => {
  const seen = new Map();

  for (const item of items) {
    for (const genre of genresFromMal(item)) {
      if (!seen.has(genre.malId)) seen.set(genre.malId, genre);
    }
  }

  if (!seen.size) return new Map();

  await Manga.Genre.bulkCreate([...seen.values()], { ignoreDuplicates: true });

  const rows = await Manga.Genre.findAll({ where: { malId: [...seen.keys()] } });
  return new Map(rows.map((row) => [row.malId, row.id]));
};

// Un lote = una pagina de MAL (hasta 500 entradas) en un solo INSERT ... ON CONFLICT DO UPDATE.
const persistPage = async (items) => {
  const mapped = items.map((item) => ({ item, row: fromMal(item) })).filter(({ row }) => row.malId && row.title);
  if (!mapped.length) return 0;

  const bySlug = new Map(mapped.map(({ row }) => [row.slug, row]));
  await Manga.Manga.bulkCreate([...bySlug.values()], { updateOnDuplicate: UPDATABLE });

  const stored = await Manga.Manga.findAll({ where: { malId: mapped.map(({ row }) => row.malId) }, attributes: ["id", "malId"] });
  const idByMal = new Map(stored.map((row) => [row.malId, row.id]));
  const genreIds = await persistGenres(items);

  const links = [];
  for (const { item, row } of mapped) {
    const mangaId = idByMal.get(row.malId);
    if (!mangaId) continue;

    for (const genre of genresFromMal(item)) {
      const genreId = genreIds.get(genre.malId);
      if (genreId) links.push({ mangaId, genreId });
    }
  }

  if (links.length) await Manga.MangaGenre.bulkCreate(links, { ignoreDuplicates: true });

  return mapped.length;
};

// Catalogo completo: el ranking global es la unica via para enumerarlo. Una pagina que falla se
// reintenta una vez; si vuelve a fallar se salta y se anota, para que un hipo de MAL no tire el barrido.
const sync = async ({ maxPages = Infinity, onProgress = () => {} } = {}) => {
  let processed = 0;
  let failed = 0;
  let page = 1;

  for (; page <= maxPages; page += 1) {
    let result = null;

    for (let attempt = 0; attempt < 2 && !result; attempt += 1) {
      try {
        result = await mal.mangaRanking({ offset: (page - 1) * mal.PAGE_SIZE });
      } catch (err) {
        if (attempt) syslog.warn('MANGA SYNC', `pagina ${page} omitida: ${err.message}`);
      }
    }

    if (!result) {
      failed += 1;
      if (failed >= 5) throw new AppError("MyAnimeList no responde: el barrido de manga se detuvo", 502);
      continue;
    }

    processed += await persistPage(result.items);
    onProgress({ page, processed });

    if (!result.hasNext) break;
  }

  return { processed, failed, pages: page };
};

// Lo que cambia a diario: lo mas popular y los mejor valorados.
const refresh = async () => {
  let processed = 0;

  for (const type of ['bypopularity', 'manga', 'manhwa']) {
    try {
      const { items } = await mal.mangaRanking({ type, limit: 200 });
      processed += await persistPage(items);
    } catch (err) {
      syslog.warn('MANGA REFRESH', `${type} omitido: ${err.message}`);
    }
  }

  return processed;
};

// ─── Lectura ─────────────────────────────────────────────────────────────────

const startOfDay = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

// ¿Sigue siendo exclusivo (acceso adelantado) para este lector?
const isEarly = (chapter, account, now = new Date()) =>
  Boolean(chapter.earlyUntil) && new Date(chapter.earlyUntil) > now && !entitlements.forAuthority(account?.authority).early;

// Abre un capitulo para un lector con sesion. Aplica el limite diario del plan: un capitulo ya abierto
// por el perfil no vuelve a contar, y uno nuevo solo se abre si queda cupo hoy. Devuelve la fila de historial.
const open = async ({ account, profile, manga, chapter }) => {
  const where = { profileId: profile.id, chapterId: chapter.id };
  const existing = await Library.ReadHistory.findOne({ where });
  if (existing) return existing;

  const { chaptersPerDay } = entitlements.forAuthority(account.authority);

  if (chaptersPerDay !== null) {
    const since = startOfDay();
    const used = await Library.ReadHistory.count({ where: { accountId: account.id, createdAt: { [Op.gte]: since } } });

    if (used >= chaptersPerDay) {
      // El cupo se renueva a las 00:00 UTC.
      throw new AppError(`Alcanzaste el limite de ${chaptersPerDay} capitulos nuevos al dia del plan gratuito`, 403, "CHAPTER_LIMIT");
    }
  }

  const [entry] = await Library.ReadHistory.findOrCreate({
    where,
    defaults: { accountId: account.id, mangaId: manga.id, page: 1, pages: chapter.pageCount },
  });

  return entry;
};

// Estado automatico de la lista de lectura: al leer pasa a "Leyendo" y, si la obra ya termino de publicarse y el
// perfil leyo todos sus capitulos, a "Completado". Solo toca obras que el perfil ya tiene en su lista.
const syncList = async ({ profile, manga, completed = false }) => {
  const entry = await Library.ReadList.findOne({ where: { profileId: profile.id, mangaId: manga.id } });
  if (!entry || (entry.status === "reading" && !completed)) return entry;

  let status = "reading";

  if (completed && manga.status === "Finished") {
    const [total, done] = await Promise.all([
      Manga.Chapter.count({ where: { mangaId: manga.id, visible: true }, distinct: true, col: "number" }),
      Library.ReadHistory.findAll({
        where: { profileId: profile.id, mangaId: manga.id, completed: true },
        include: [{ model: Manga.Chapter, as: "chapter", attributes: ["number"], where: { visible: true }, required: true }],
      }),
    ]);

    if (total > 0 && new Set(done.map((row) => row.chapter.number)).size >= total) status = "completed";
  }

  if (entry.status !== status) await entry.update({ status });
  return entry;
};

const DEFAULT_LANGUAGE = "es";

// Codigo de idioma valido ("es", "en", "es-419") o null.
const languageOf = (value) => {
  const code = String(value ?? "").trim().toLowerCase();
  return /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(code) ? code : null;
};

// Capitulo publicado por numero e idioma. Sin idioma: el principal del manga, si no el español y si no el primero que haya.
// `options` admite `include` y `order` de Sequelize.
const findChapter = async (mangaId, number, language, options = {}) => {
  const where = { mangaId, number, visible: true };
  const wanted = languageOf(language);

  if (wanted) return Manga.Chapter.findOne({ where: { ...where, language: wanted }, ...options });

  const available = (await Manga.Chapter.findAll({ where, attributes: ["language"], order: [["language", "ASC"]] })).map((row) => row.language);
  if (!available.length) return null;

  const principal = (await Manga.Manga.findByPk(mangaId, { attributes: ["defaultLanguage"], raw: true }))?.defaultLanguage;
  const pick = [principal, DEFAULT_LANGUAGE].find((code) => code && available.includes(code)) ?? available[0];

  return Manga.Chapter.findOne({ where: { ...where, language: pick }, ...options });
};

module.exports = { syncList, UPDATABLE, DEFAULT_LANGUAGE, languageOf, findChapter, persistPage, sync, refresh, isEarly, open, startOfDay };
