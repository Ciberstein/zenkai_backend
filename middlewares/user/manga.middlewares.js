const Manga = require("../../models/manga.models");
const AppError = require("../../utils/appError");
const catchAsync = require("../../utils/catchAsync");
const { isInteger } = require("../../utils/validators");
const { canViewAdult } = require("../../utils/roles");
const { mangaAllowed } = require("../../utils/kids.util");
const mangaService = require("../../services/modules/manga.service");

const STATUSES = ['reading', 'planned', 'completed', 'on_hold', 'dropped'];

// El cliente habla siempre en ids de MAL: cada escritura lo resuelve a nuestra obra antes de tocar la biblioteca.
exports.manga = catchAsync(async (req, _, next) => {
  const malId = req.params.malId ?? req.body.malId;

  if (!isInteger(malId)) {
    return next(new AppError(`Manga ID must be a valid integer`, 406));
  }

  const manga = await Manga.Manga.findOne({ where: { malId: Number(malId) } });

  if (!manga) {
    return next(new AppError(`Manga not found`, 404));
  }

  // Sin el rol (o en un perfil infantil) no se puede agregar, valorar ni comentar el +18.
  // Quitar (DELETE) si se deja, para limpiar lo que ya hubiera en la lista.
  if ((manga.adult && !canViewAdult(req.sessionAccount) || !mangaAllowed(manga, req.sessionAccount)) && req.method !== 'DELETE') {
    return next(new AppError(`Manga not found`, 404));
  }

  req.manga = manga;

  next();
});

exports.status = (req, _, next) => {
  const { status } = req.body;

  if (status && !STATUSES.includes(status)) {
    return next(new AppError(`Status must be one of: ${STATUSES.join(', ')}`, 406));
  }

  next();
};

exports.score = (req, _, next) => {
  const { score } = req.body;

  if (!isInteger(score) || Number(score) < 1 || Number(score) > 10) {
    return next(new AppError(`Score must be an integer between 1 and 10`, 406));
  }

  next();
};

exports.comment = catchAsync(async (req, _, next) => {
  const { body, chapterId } = req.body;

  if (!body || !String(body).trim()) {
    return next(new AppError(`Comment body is required`, 406));
  }

  if (String(body).length > 2000) {
    return next(new AppError(`Comment cannot exceed 2000 characters`, 406));
  }

  if (chapterId !== undefined && chapterId !== null) {
    const chapter = isInteger(chapterId) && await Manga.Chapter.findOne({ where: { id: Number(chapterId), mangaId: req.manga.id } });
    if (!chapter) return next(new AppError(`Chapter not found`, 404));
  }

  next();
});

// Progreso de lectura: la obra por :malId/body y el capitulo por su numero.
exports.progress = catchAsync(async (req, _, next) => {
  const { number, page, pages } = req.body;

  if (!Number.isFinite(Number(number)) || Number(number) < 0) {
    return next(new AppError(`Chapter number must be a valid number`, 406));
  }

  if (!isInteger(page) || Number(page) < 1) {
    return next(new AppError(`Page must be a positive integer`, 406));
  }

  if (pages !== undefined && (!isInteger(pages) || Number(pages) < 1)) {
    return next(new AppError(`Pages must be a positive integer`, 406));
  }

  // `language` (opcional): el idioma en que se esta leyendo; sin el, el que se abre por defecto.
  const chapter = await mangaService.findChapter(req.manga.id, Number(number), req.body.language);

  if (!chapter) {
    return next(new AppError(`Chapter not found`, 404));
  }

  req.chapter = chapter;

  next();
});

exports.resumeVisibility = (req, _, next) => {
  const id = Number(req.params.mangaId);

  if (!/^\d+$/.test(req.params.mangaId) || !Number.isInteger(id) || id < 1 || id > 2147483647) {
    return next(new AppError("Invalid manga ID", 406));
  }

  if (typeof req.body?.hidden !== "boolean") {
    return next(new AppError("Hidden must be a boolean", 406));
  }

  next();
};
