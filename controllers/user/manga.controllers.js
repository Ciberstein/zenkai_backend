const Library = require("../../models/library.models");
const Manga = require("../../models/manga.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const AppError = require("../../utils/appError");
const { paginate, meta } = require("../../utils/pagination.util");
const { canViewAdult } = require("../../utils/roles");
const { mangaFilter } = require("../../utils/kids.util");

const { manga: service } = services;

const MANGA_ATTRS = ["id", "malId", "slug", "title", "image", "score", "type", "chaptersCount", "year", "adult"];

// Lo oculto desde el panel no sale en las listas personales, y el +18 solo con el rol.
const visibleManga = (req) => ({
  model: Manga.Manga, as: "manga", attributes: MANGA_ATTRS, required: true,
  where: { visible: true, ...(canViewAdult(req.sessionAccount) ? {} : { adult: false }), ...mangaFilter(req.sessionAccount) },
});

exports.list = catchAsync(async (req, res) => {
  const { page, limit, offset } = paginate(req.query);
  const { status } = req.query;

  const { count, rows } = await Library.ReadList.findAndCountAll({
    where: { profileId: req.profile.id, ...(status ? { status } : {}) },
    attributes: ["id", "status", "createdAt"],
    include: [visibleManga(req)],
    order: [["updatedAt", "DESC"]],
    limit,
    offset,
  });

  return res.status(200).send({ data: rows, pagination: meta({ page, limit, count }) });
});

exports.track = catchAsync(async (req, res) => {
  const [entry] = await Library.ReadList.findOrCreate({
    where: { profileId: req.profile.id, mangaId: req.manga.id },
    defaults: { accountId: req.sessionAccount.id, status: req.body.status ?? 'planned' },
  });

  if (req.body.status && entry.status !== req.body.status) {
    await entry.update({ status: req.body.status });
  }

  return res.status(200).send(entry);
});

exports.untrack = catchAsync(async (req, res) => {
  await Library.ReadList.destroy({ where: { profileId: req.profile.id, mangaId: req.manga.id } });

  return res.status(200).send({ message: "Removed from reading list" });
});

exports.state = catchAsync(async (req, res) => {
  const where = { profileId: req.profile.id, mangaId: req.manga.id };

  const [entry, favorite, rating] = await Promise.all([
    Library.ReadList.findOne({ where, attributes: ["status"] }),
    Library.ReadFavorite.findOne({ where, attributes: ["id"] }),
    Library.ReadRating.findOne({ where, attributes: ["score"] }),
  ]);

  return res.status(200).send({
    tracked: Boolean(entry),
    status: entry?.status ?? null,
    favorited: Boolean(favorite),
    score: rating?.score ?? null,
  });
});

exports.ids = catchAsync(async (req, res) => {
  const where = { profileId: req.profile.id };
  const include = [{ model: Manga.Manga, as: "manga", attributes: ["malId"], required: true }];

  const [list, favorites] = await Promise.all([
    Library.ReadList.findAll({ where, attributes: ["id"], include }),
    Library.ReadFavorite.findAll({ where, attributes: ["id"], include }),
  ]);

  return res.status(200).send({
    list: list.map((entry) => entry.manga.malId),
    favorites: favorites.map((entry) => entry.manga.malId),
  });
});

exports.favorites = catchAsync(async (req, res) => {
  const { page, limit, offset } = paginate(req.query);

  const { count, rows } = await Library.ReadFavorite.findAndCountAll({
    where: { profileId: req.profile.id },
    attributes: ["id", "createdAt"],
    include: [visibleManga(req)],
    order: [["createdAt", "DESC"], ["id", "DESC"]],
    limit,
    offset,
  });

  return res.status(200).send({ data: rows, pagination: meta({ page, limit, count }) });
});

exports.favorite = catchAsync(async (req, res) => {
  const [favorite, created] = await Library.ReadFavorite.findOrCreate({
    where: { profileId: req.profile.id, mangaId: req.manga.id },
    defaults: { accountId: req.sessionAccount.id },
  });

  return res.status(created ? 201 : 200).send(favorite);
});

exports.unfavorite = catchAsync(async (req, res) => {
  await Library.ReadFavorite.destroy({ where: { profileId: req.profile.id, mangaId: req.manga.id } });

  return res.status(200).send({ message: "Removed from favorites" });
});

exports.rate = catchAsync(async (req, res) => {
  const score = Number(req.body.score);

  const [rating] = await Library.ReadRating.findOrCreate({
    where: { profileId: req.profile.id, mangaId: req.manga.id },
    defaults: { accountId: req.sessionAccount.id, score },
  });

  if (rating.score !== score) await rating.update({ score });

  return res.status(200).send(rating);
});

exports.comment = catchAsync(async (req, res) => {
  const comment = await Library.ReadComment.create({
    accountId: req.sessionAccount.id,
    profileId: req.profile.id,
    mangaId: req.manga.id,
    chapterId: req.body.chapterId ?? null,
    body: String(req.body.body).trim(),
    spoiler: Boolean(req.body.spoiler),
  });

  return res.status(201).send(comment);
});

exports.uncomment = catchAsync(async (req, res) => {
  const deleted = await Library.ReadComment.destroy({
    where: { id: req.params.id, accountId: req.sessionAccount.id },
  });

  if (!deleted) {
    return res.status(404).send({ status: "error", message: "Comment not found" });
  }

  return res.status(200).send({ message: "Comment deleted" });
});

const HISTORY_INCLUDE = (req) => [
  { ...visibleManga(req), attributes: ["id", "malId", "slug", "title", "image", "readingDirection"] },
  { model: Manga.Chapter, as: "chapter", attributes: ["id", "number", "language", "title", "pageCount"] },
];

exports.history = catchAsync(async (req, res) => {
  const { page, limit, offset } = paginate(req.query);

  const { count, rows } = await Library.ReadHistory.findAndCountAll({
    where: { profileId: req.profile.id },
    attributes: ["id", "page", "pages", "completed", "updatedAt"],
    include: HISTORY_INCLUDE(req),
    order: [["updatedAt", "DESC"]],
    limit,
    offset,
  });

  return res.status(200).send({ data: rows, pagination: meta({ page, limit, count }) });
});

// "Continuar leyendo": el capitulo sin terminar mas reciente de cada obra.
exports.resume = catchAsync(async (req, res) => {
  const rows = await Library.ReadHistory.findAll({
    where: { profileId: req.profile.id, completed: false, hiddenFromResume: false },
    attributes: ["id", "mangaId", "page", "pages", "updatedAt"],
    include: HISTORY_INCLUDE(req),
    order: [["updatedAt", "DESC"]],
  });

  const seen = new Set();
  const data = rows.filter((row) => {
    if (seen.has(row.mangaId)) return false;
    seen.add(row.mangaId);
    return true;
  });

  return res.status(200).send(data.slice(0, Number(req.query.limit) || 12));
});

exports.setResumeHidden = catchAsync(async (req, res) => {
  const [count] = await Library.ReadHistory.update(
    { hiddenFromResume: req.body.hidden },
    { where: { profileId: req.profile.id, mangaId: Number(req.params.mangaId), completed: false }, silent: true },
  );

  if (!count) throw new AppError("No unfinished chapters", 404);

  return res.status(200).send({ hidden: req.body.hidden });
});

// El lector avisa al cambiar de pagina. Abrir un capitulo nuevo aqui tambien cuenta para el limite diario,
// asi que no se puede saltar la comprobacion de `GET /manga/:malId/chapters/:number` llamando solo a esto.
exports.progress = catchAsync(async (req, res) => {
  if (service.isEarly(req.chapter, req.sessionAccount)) {
    throw new AppError("Chapter is in early access", 403, "CHAPTER_EARLY");
  }

  const entry = await service.open({ account: req.sessionAccount, profile: req.profile, manga: req.manga, chapter: req.chapter });

  const page = Number(req.body.page);
  const pages = Number(req.body.pages) || req.chapter.pageCount || entry.pages;
  const completed = Boolean(pages) && page >= pages;

  const changes = { page: pages ? Math.min(page, pages) : page, pages, completed: completed || entry.completed };
  if (req.body.played === true) changes.hiddenFromResume = false;

  await entry.update(changes);

  return res.status(200).send(entry);
});

exports.removeHistory = catchAsync(async (req, res) => {
  await Library.ReadHistory.destroy({ where: { id: req.params.id, profileId: req.profile.id } });

  return res.status(200).send({ message: "Entry removed" });
});

exports.clearHistory = catchAsync(async (req, res) => {
  await Library.ReadHistory.destroy({ where: { profileId: req.profile.id } });

  return res.status(200).send({ message: "History cleared" });
});
