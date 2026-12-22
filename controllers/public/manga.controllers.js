const { Op } = require("sequelize");
const Manga = require("../../models/manga.models");
const Library = require("../../models/library.models");
const Accounts = require("../../models/accounts.models");
const Profile = require("../../models/profile.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const AppError = require("../../utils/appError");
const { paginate, meta } = require("../../utils/pagination.util");
const { fromMal } = require("../../utils/manga.util");
const { canViewAdult } = require("../../utils/roles");
const { mangaFilter, mangaAllowed } = require("../../utils/kids.util");
const { db } = require("../../database/config");

const { mal, manga: service } = services;

const STALE_DAYS = 14;

// Marca si la obra ya tiene algun capitulo publicado, y cuantos.
const published = `(SELECT COUNT(DISTINCT c."number") FROM "manga"."manga_chapters" c WHERE c."mangaId" = "manga_manga"."id" AND c."visible" = true)`;

const CARD_ATTRS = [
  "id", "malId", "slug", "title", "titleEnglish", "image", "score", "type", "chaptersCount",
  "volumes", "year", "status", "popularity", "members", "adult", "readingDirection",
];

const cards = () => [
  ...CARD_ATTRS,
  [db.literal(`${published}::int`), "chaptersAvailable"],
  [db.literal(`(${published} > 0)`), "available"],
];

const ORDERS = {
  score: '"score" DESC NULLS LAST',
  popularity: '"popularity" ASC NULLS LAST',
  members: '"members" DESC NULLS LAST',
  rank: '"rank" ASC NULLS LAST',
  start_date: '"publishedFrom" DESC NULLS LAST',
  title: '"title" ASC',
  // Lo que se subio hace menos: lo ultimo que se puede leer.
  updated: `(SELECT MAX(c."publishedAt") FROM "manga"."manga_chapters" c WHERE c."mangaId" = "manga_manga"."id" AND c."visible" = true) DESC NULLS LAST`,
};

const order = (by) => [db.literal(ORDERS[by] ?? ORDERS.popularity)];

const byGenres = (value) => {
  const ids = String(value).split(",").map((id) => parseInt(id, 10)).filter(Number.isInteger);
  if (!ids.length) return null;

  return db.literal(`(
    SELECT mg."mangaId"
      FROM "manga"."manga_manga_genres" mg
      JOIN "manga"."manga_genres" g ON g."id" = mg."genreId"
     WHERE g."malId" IN (${ids.join(",")})
     GROUP BY mg."mangaId"
    HAVING COUNT(DISTINCT g."id") = ${ids.length}
  )`);
};

const byQuery = (q) => {
  const term = `%${String(q).trim()}%`;

  return [
    { title: { [Op.iLike]: term } },
    { titleEnglish: { [Op.iLike]: term } },
    { titleJapanese: { [Op.iLike]: term } },
    db.literal(`EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE("manga_manga"."titles", '[]'::jsonb)) AS t
       WHERE t->>'title' ILIKE ${db.escape(term)}
    )`),
  ];
};

const pagination = ({ page, limit, count }) => {
  const info = meta({ page, limit, count });
  return { ...info, last_visible_page: info.pages, has_next_page: page < info.pages };
};

exports.search = catchAsync(async (req, res) => {
  const { page, limit, offset } = paginate(req.query);

  if (req.query.adult === "only" && !canViewAdult(req.sessionAccount)) {
    throw new AppError("Not found", 404);
  }

  const { q, genres, type, status, year, min_score, order_by, available } = req.query;
  const where = { visible: true, adult: req.query.adult === "only", ...mangaFilter(req.sessionAccount) };

  if (q) where[Op.or] = byQuery(q);
  if (type) where.type = { [Op.iLike]: type };
  if (status) where.status = { [Op.iLike]: `%${status}%` };
  if (year) where.year = Number(year);
  if (min_score) where.score = { [Op.gte]: Number(min_score) };
  if (available === "true") where[Op.and] = [db.literal(`${published} > 0`)];

  const genreFilter = genres ? byGenres(genres) : null;
  if (genreFilter) where.id = { [Op.in]: genreFilter };

  const { count, rows } = await Manga.Manga.findAndCountAll({
    where,
    attributes: cards(),
    order: order(order_by),
    limit,
    offset,
  });

  return res.status(200).send({ data: rows, pagination: pagination({ page, limit, count }) });
});

exports.genres = catchAsync(async (_, res) => {
  const genres = await Manga.Genre.findAll({ attributes: ["id", "malId", "name", "slug"], order: [["name", "ASC"]] });

  return res.status(200).send(genres);
});

// Revalidacion perezosa contra MAL al visitar una ficha vieja; si falla se sirve lo que hay guardado.
const revalidate = async (manga) => {
  const age = Date.now() - new Date(manga.syncedAt ?? 0).getTime();
  if (age < STALE_DAYS * 86_400_000) return manga;

  try {
    await service.persistPage([await mal.manga(manga.malId)]);
    return await manga.reload();
  } catch {
    return manga;
  }
};

const counts = async (mangaId) => {
  const [chaptersAvailable] = await Promise.all([
    Manga.Chapter.count({ where: { mangaId, visible: true }, distinct: true, col: "number" }),
  ]);

  return { chaptersAvailable, available: chaptersAvailable > 0 };
};

exports.manga = catchAsync(async (req, res) => {
  if (req.manga) {
    const manga = await revalidate(req.manga);

    return res.status(200).send({ ...manga.toJSON(), mal_id: manga.malId, ...(await counts(manga.id)) });
  }

  // No esta en el espejo (entrada recien dada de alta en MAL): se pide en vivo y se guarda.
  const detail = await mal.manga(req.malId);
  await service.persistPage([detail]);

  const created = await Manga.Manga.findOne({
    where: { malId: req.malId },
    include: [{ model: Manga.Genre, as: "genres", attributes: ["id", "name", "slug"], through: { attributes: [] } }],
  });

  if (!created || (created.adult && !canViewAdult(req.sessionAccount)) || !mangaAllowed(created, req.sessionAccount)) {
    throw new AppError("Manga not found", 404);
  }

  return res.status(200).send({ ...created.toJSON(), mal_id: created.malId, chaptersAvailable: 0, available: false });
});

const entry = (node) => ({
  mal_id: node.id,
  title: node.title,
  image: node.main_picture?.large ?? node.main_picture?.medium ?? null,
  ...(node.relation ? { relation: node.relation } : {}),
  ...(node.media_type ? { type: node.media_type } : {}),
});

// Se devuelve la fila local cuando existe (trae nuestro slug y `available`) y la de MAL solo para lo que
// aun no este replicado. El +18 no aparece como recomendacion de una obra normal.
const resolve = async (entries, account) => {
  const local = await Manga.Manga.findAll({
    where: { malId: entries.map((item) => item.id), visible: true },
    attributes: [...cards(), "rating", "defaultLanguage"],
  });

  const byMal = new Map(local.map((row) => [row.malId, row]));

  // En un perfil infantil solo lo replicado y apto: lo de MAL en vivo no trae clasificacion.
  return entries.filter((item) => !byMal.get(item.id)?.adult && (!account?.profile?.isKids || (byMal.has(item.id) && mangaAllowed(byMal.get(item.id), account)))).map((item) => {
    const row = byMal.get(item.id);
    if (!row) return entry(item);

    return { ...row.toJSON(), mal_id: row.malId, ...(item.relation ? { relation: item.relation } : {}) };
  });
};

exports.recommendations = catchAsync(async (req, res) => {
  const detail = await mal.manga(req.malId).catch(() => null);
  if (!detail) return res.status(200).send([]);

  return res.status(200).send(await resolve(mal.mangaRecommendations(detail), req.sessionAccount));
});

exports.related = catchAsync(async (req, res) => {
  const detail = await mal.manga(req.malId).catch(() => null);
  if (!detail) return res.status(200).send([]);

  return res.status(200).send(await resolve(mal.mangaRelated(detail), req.sessionAccount));
});

// Lista de capitulos publicados. Con sesion se adjunta el progreso del perfil; `early` marca los que aun
// son de acceso adelantado y `locked` los que este lector todavia no puede abrir.
exports.chapters = catchAsync(async (req, res) => {
  const where = { mangaId: req.manga.id, visible: true };
  const attributes = ["id", "number", "language", "languageLabel", "title", "volume", "pageCount", "publishedAt", "earlyUntil"];
  // Idiomas con capitulos publicados (siempre todos, aunque se filtre por uno) y filtro opcional `?language=`.
  const languages = (await Manga.Chapter.findAll({ where, attributes: ["language"], group: ["language"], order: [["language", "ASC"]], raw: true })).map((row) => row.language);
  const wanted = service.languageOf(req.query.language);
  if (wanted) where.language = wanted;
  const direction = req.query.sort === "desc" ? "DESC" : "ASC";
  const paged = req.query.page !== undefined;

  let chapters;
  let extra = {};

  if (paged) {
    const { page, limit, offset } = paginate(req.query);
    const [{ count, rows }, first, last] = await Promise.all([
      Manga.Chapter.findAndCountAll({ where, attributes, order: [["number", direction]], limit, offset }),
      Manga.Chapter.min("number", { where }),
      Manga.Chapter.max("number", { where }),
    ]);

    chapters = rows;
    extra = { pagination: pagination({ page, limit, count }), first: first ?? null, last: last ?? null, languages };
  } else {
    chapters = await Manga.Chapter.findAll({ where, attributes, order: [["number", direction]] });
  }

  const history = req.sessionAccount
    ? await Library.ReadHistory.findAll({
      where: { profileId: req.profile.id, mangaId: req.manga.id, ...(paged ? { chapterId: chapters.map((chapter) => chapter.id) } : {}) },
      attributes: ["chapterId", "page", "pages", "completed"],
    })
    : [];

  const byChapter = new Map(history.map((row) => [row.chapterId, row]));

  const data = chapters.map((chapter) => {
    const { earlyUntil, ...rest } = chapter.toJSON();
    const early = service.isEarly(chapter, req.sessionAccount);

    return { ...rest, early, earlyUntil: early ? earlyUntil : null, history: byChapter.get(chapter.id) ?? null };
  });

  // Sin paginar se sigue devolviendo la lista a secas; los idiomas disponibles van en una cabecera.
  if (!paged) res.set("X-Manga-Languages", languages.join(","));

  return res.status(200).send(paged ? { data, ...extra } : data);
});

// Un capitulo con sus paginas. La web es publica, el lector no: un invitado recibe los datos del capitulo pero
// no las paginas (`locked`). El acceso adelantado y el limite diario del plan gratuito tambien lo bloquean.
exports.chapter = catchAsync(async (req, res) => {
  const chapter = await service.findChapter(req.manga.id, req.number, req.query.language, {
    include: [{ model: Manga.Page, as: "pages", attributes: ["number", "url", "width", "height"], required: false }],
    order: [[{ model: Manga.Page, as: "pages" }, "number", "ASC"]],
  });

  if (!chapter) {
    return res.status(404).send({ status: "error", message: "Chapter not found" });
  }

  // Anterior y siguiente, en el mismo idioma que se esta leyendo; `translations` son los idiomas de este numero.
  const neighbours = async () => {
    const same = { mangaId: req.manga.id, visible: true, language: chapter.language };
    const [previous, next, translations] = await Promise.all([
      Manga.Chapter.findOne({ where: { ...same, number: { [Op.lt]: chapter.number } }, attributes: ["number"], order: [["number", "DESC"]] }),
      Manga.Chapter.findOne({ where: { ...same, number: { [Op.gt]: chapter.number } }, attributes: ["number"], order: [["number", "ASC"]] }),
      Manga.Chapter.findAll({ where: { mangaId: req.manga.id, visible: true, number: chapter.number }, attributes: ["language", "languageLabel"], order: [["language", "ASC"]], raw: true }),
    ]);

    return { previous: previous?.number ?? null, next: next?.number ?? null, translations: translations.map((row) => ({ language: row.language, label: row.languageLabel })) };
  };

  const { pages, earlyUntil, ...basic } = chapter.toJSON();
  const manga = { malId: req.manga.malId, title: req.manga.title, slug: req.manga.slug, readingDirection: req.manga.readingDirection };
  const around = await neighbours();

  if (!req.sessionAccount) {
    return res.status(200).send({ ...basic, ...around, manga, pages: [], locked: "login" });
  }

  if (service.isEarly(chapter, req.sessionAccount)) {
    return res.status(200).send({ ...basic, ...around, manga, pages: [], locked: "early", earlyUntil });
  }

  const history = await service.open({ account: req.sessionAccount, profile: req.profile, manga: req.manga, chapter });

  return res.status(200).send({
    ...basic,
    ...around,
    manga,
    pages,
    locked: false,
    history: { page: history.page, pages: history.pages, completed: history.completed },
  });
});

const withAuthor = (comment) => {
  const data = comment.toJSON();
  if (data.account && data.profile) data.account.profile = data.profile;
  return data;
};

exports.comments = catchAsync(async (req, res) => {
  const where = { mangaId: req.manga.id };
  if (req.query.chapterId) where.chapterId = Number(req.query.chapterId);

  const comments = await Library.ReadComment.findAll({
    where,
    attributes: ["id", "body", "spoiler", "chapterId", "createdAt"],
    order: [["createdAt", "DESC"]],
    include: [{
      as: "account",
      model: Accounts.Account,
      attributes: ["id", "username", "authority"],
      include: [{ model: Profile.Profiles, as: "profile", attributes: ["nickname", "avatar"] }],
    }, {
      as: "profile",
      model: Profile.Profiles,
      attributes: ["id", "nickname", "avatar"],
    }],
  });

  return res.status(200).send(comments.map(withAuthor));
});
