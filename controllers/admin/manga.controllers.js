const Manga = require("../../models/manga.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const LOG_ACTIONS = require("../../utils/log.actions");
const AppError = require("../../utils/appError");
const { paginate, meta } = require("../../utils/pagination.util");
const { Op, literal } = require("sequelize");
const { persistPage } = require("../../services/modules/manga.service");

const { mal } = services;

// Catalogo de manga con cuantos capitulos tiene cargados y cuantos son visibles. `visible=0|1` y
// `loaded=1` (solo los que ya tienen capitulos) acotan la lista.
exports.list = catchAsync(async (req, res) => {
  const { page, limit, offset } = paginate(req.query);
  const { q, visible, loaded } = req.query;

  const count = (extra = "") =>
    literal(`(SELECT COUNT(*) FROM manga.manga_chapters c WHERE c."mangaId" = "manga_manga"."id"${extra})`);

  const { count: total, rows } = await Manga.Manga.findAndCountAll({
    where: {
      ...(q ? { [Op.or]: [{ title: { [Op.iLike]: `%${q}%` } }, { titleEnglish: { [Op.iLike]: `%${q}%` } }] } : {}),
      ...(visible === "0" ? { visible: false } : {}),
      ...(visible === "1" ? { visible: true } : {}),
      ...(loaded === "1" ? { id: { [Op.in]: literal(`(SELECT "mangaId" FROM manga.manga_chapters)`) } } : {}),
    },
    attributes: {
      exclude: ["synopsis", "titles", "authors", "serialization"],
      include: [[count(), "chapterCount"], [count(` AND c."visible" = true`), "visibleChapters"]],
    },
    // Lo mas reciente primero cuando se filtra por cargados; si no, por popularidad como el catalogo.
    order: loaded === "1" ? [["updatedAt", "DESC"]] : [[literal(`"manga_manga"."popularity" ASC NULLS LAST`)], ["id", "ASC"]],
    limit,
    offset,
  });

  return res.status(200).send({ data: rows, pagination: meta({ page, limit, count: total }) });
});

exports.show = catchAsync(async (req, res) => {
  const { id, malId, title, titleEnglish, image, visible, adult, readingDirection } = req.manga;
  return res.status(200).send({ id, malId, title, titleEnglish, image, visible, adult, readingDirection });
});

// Trae (o refresca) un manga desde MyAnimeList por su id. Se puede repetir sin riesgo.
exports.sync = catchAsync(async (req, res, next) => {
  const malId = Number(req.params.malId);
  if (!Number.isInteger(malId) || malId < 1) return next(new AppError("Manga ID must be a valid integer", 406));

  const payload = await mal.manga(malId);
  if (!payload?.id) return next(new AppError("Manga not found", 404));

  await persistPage([payload]);
  const manga = await Manga.Manga.findOne({ where: { malId } });

  services.logger.fromRequest(req, { action: LOG_ACTIONS.MANGA_SYNC, meta: { malId, title: manga?.title } });

  return res.status(200).send(manga);
});

// Solo lo que una resincronizacion no pisa: visibilidad y sentido de lectura.
exports.update = catchAsync(async (req, res, next) => {
  const { visible, readingDirection } = req.body;
  const payload = {};

  if (visible !== undefined) {
    if (typeof visible !== "boolean") return next(new AppError("visible must be a boolean", 400));
    payload.visible = visible;
  }

  if (readingDirection !== undefined) {
    if (!["rtl", "ltr"].includes(readingDirection)) return next(new AppError("readingDirection must be rtl or ltr", 400));
    payload.readingDirection = readingDirection;
  }

  await req.manga.update(payload);

  services.logger.fromRequest(req, {
    action: LOG_ACTIONS.MANGA_UPDATE,
    meta: { malId: req.manga.malId, ...payload },
  });

  return res.status(200).send(req.manga);
});

exports.chapters = catchAsync(async (req, res) => {
  const chapters = await Manga.Chapter.findAll({
    where: { mangaId: req.manga.id },
    order: [["number", "ASC"]],
  });

  return res.status(200).send(chapters);
});

// Visibilidad, acceso adelantado (`earlyUntil`: fecha o null) y datos de la ficha. Borrar un capitulo
// (con sus imagenes) es cosa de la app uploader, que es quien sabe donde estan en R2.
exports.chapter = catchAsync(async (req, res, next) => {
  const { visible, earlyUntil, title, volume } = req.body;
  const payload = {};

  if (visible !== undefined) {
    if (typeof visible !== "boolean") return next(new AppError("visible must be a boolean", 400));
    payload.visible = visible;
    // Al publicar por primera vez queda la fecha, como hace el uploader.
    if (visible && !req.chapter.publishedAt) payload.publishedAt = new Date();
  }

  if (earlyUntil !== undefined) {
    const date = earlyUntil === null ? null : new Date(earlyUntil);
    if (date !== null && Number.isNaN(date.getTime())) return next(new AppError("earlyUntil must be a date or null", 400));
    payload.earlyUntil = date;
  }

  if (title !== undefined) payload.title = title === null ? null : String(title).slice(0, 255);
  if (volume !== undefined) {
    if (volume !== null && !Number.isInteger(volume)) return next(new AppError("volume must be an integer or null", 400));
    payload.volume = volume;
  }

  await req.chapter.update(payload);

  services.logger.fromRequest(req, {
    action: LOG_ACTIONS.MANGA_CHAPTER_UPDATE,
    meta: { mangaId: req.chapter.mangaId, number: req.chapter.number, ...payload },
  });

  return res.status(200).send(req.chapter);
});
