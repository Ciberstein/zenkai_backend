const Library = require("../../models/library.models");
const Anime = require("../../models/anime.models");
const availability = require("../../services/modules/availability.service");
const catchAsync = require("../../utils/catchAsync");
const { paginate, meta } = require("../../utils/pagination.util");

const { canViewAdult } = require("../../utils/roles");
const { animeFilter } = require("../../utils/kids.util");

// Lo oculto desde el panel no sale en las listas personales, y el +18 solo con el rol.
const visibleAnime = (req) => ({
  model: Anime.Anime, as: "anime", attributes: ANIME_ATTRS, required: true,
  where: { visible: true, ...(canViewAdult(req.sessionAccount) ? {} : { adult: false }), ...animeFilter(req.sessionAccount) },
});

const ANIME_ATTRS = ["id", "malId", "slug", "title", "image", "score", "type", "episodesCount", "year"];

exports.watchlist = catchAsync(async (req, res) => {
  const { page, limit, offset } = paginate(req.query);
  const { status } = req.query;

  const { count, rows } = await Library.Watchlist.findAndCountAll({
    where: { profileId: req.profile.id, ...(status ? { status } : {}) },
    attributes: ["id", "status", "createdAt"],
    include: [visibleAnime(req)],
    order: [["updatedAt", "DESC"]],
    limit,
    offset,
  });

  return res.status(200).send({ data: rows, pagination: meta({ page, limit, count }) });
});

// Upsert rather than create: the UI toggles a status from a dropdown and
// should not care whether the title was already on the list.
exports.track = catchAsync(async (req, res) => {
  // Solo al agregarlo por primera vez: si ya se podia ver (aunque fuera a medias) no hay nada que avisar.
  const [{ playable }] = await availability.stats([req.anime.id]);

  const [entry] = await Library.Watchlist.findOrCreate({
    where: { profileId: req.profile.id, animeId: req.anime.id },
    defaults: { accountId: req.sessionAccount.id, status: req.body.status ?? 'planned', notifyOnReady: playable === 0 },
  });

  if (req.body.status && entry.status !== req.body.status) {
    await entry.update({ status: req.body.status });
  }

  return res.status(200).send(entry);
});

exports.untrack = catchAsync(async (req, res) => {
  await Library.Watchlist.destroy({
    where: { profileId: req.profile.id, animeId: req.anime.id },
  });

  return res.status(200).send({ message: "Removed from watchlist" });
});

// Si el titulo ya esta en la lista (y con que estado) y en favoritos: lo que pinta la ficha del anime.
exports.state = catchAsync(async (req, res) => {
  const where = { profileId: req.profile.id, animeId: req.anime.id };

  const [entry, favorite] = await Promise.all([
    Library.Watchlist.findOne({ where, attributes: ["status"] }),
    Library.Favorite.findOne({ where, attributes: ["id"] }),
  ]);

  return res.status(200).send({ tracked: Boolean(entry), status: entry?.status ?? null, favorited: Boolean(favorite) });
});

// Solo los malId de lo que ya esta en la lista y en favoritos: con esto las tarjetas de
// cualquier pagina saben su estado sin pedir uno por tarjeta.
exports.ids = catchAsync(async (req, res) => {
  const where = { profileId: req.profile.id };
  const include = [{ model: Anime.Anime, as: "anime", attributes: ["malId"], required: true }];

  const [watchlist, favorites] = await Promise.all([
    Library.Watchlist.findAll({ where, attributes: ["id"], include }),
    Library.Favorite.findAll({ where, attributes: ["id"], include }),
  ]);

  return res.status(200).send({
    watchlist: watchlist.map((entry) => entry.anime.malId),
    favorites: favorites.map((entry) => entry.anime.malId),
  });
});

exports.favorites = catchAsync(async (req, res) => {
  const { page, limit, offset } = paginate(req.query);

  const { count, rows } = await Library.Favorite.findAndCountAll({
    where: { profileId: req.profile.id },
    attributes: ["id", "createdAt"],
    include: [visibleAnime(req)],
    order: [["createdAt", "DESC"], ["id", "DESC"]],
    limit,
    offset,
  });

  return res.status(200).send({ data: rows, pagination: meta({ page, limit, count }) });
});

exports.favorite = catchAsync(async (req, res) => {
  const [favorite, created] = await Library.Favorite.findOrCreate({
    where: { profileId: req.profile.id, animeId: req.anime.id },
    defaults: { accountId: req.sessionAccount.id },
  });

  return res.status(created ? 201 : 200).send(favorite);
});

exports.unfavorite = catchAsync(async (req, res) => {
  await Library.Favorite.destroy({
    where: { profileId: req.profile.id, animeId: req.anime.id },
  });

  return res.status(200).send({ message: "Removed from favorites" });
});

exports.rate = catchAsync(async (req, res) => {
  const [rating] = await Library.Rating.findOrCreate({
    where: { profileId: req.profile.id, animeId: req.anime.id },
    defaults: { accountId: req.sessionAccount.id, score: Number(req.body.score) },
  });

  if (rating.score !== Number(req.body.score)) {
    await rating.update({ score: Number(req.body.score) });
  }

  return res.status(200).send(rating);
});

exports.comment = catchAsync(async (req, res) => {
  const comment = await Library.Comment.create({
    accountId: req.sessionAccount.id,
    profileId: req.profile.id,
    animeId: req.anime.id,
    episodeId: req.body.episodeId ?? null,
    body: String(req.body.body).trim(),
    spoiler: Boolean(req.body.spoiler),
  });

  return res.status(201).send(comment);
});

exports.uncomment = catchAsync(async (req, res, next) => {
  const deleted = await Library.Comment.destroy({
    where: { id: req.params.id, accountId: req.sessionAccount.id },
  });

  if (!deleted) {
    return res.status(404).send({ status: "error", message: "Comment not found" });
  }

  return res.status(200).send({ message: "Comment deleted" });
});
