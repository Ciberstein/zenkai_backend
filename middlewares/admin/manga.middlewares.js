const Manga = require("../../models/manga.models");
const AppError = require("../../utils/appError");
const catchAsync = require("../../utils/catchAsync");
const { isInteger } = require("../../utils/validators");

exports.manga = catchAsync(async (req, _, next) => {
  if (!isInteger(req.params.id)) return next(new AppError("Manga ID must be a valid integer", 406));

  const manga = await Manga.Manga.findByPk(req.params.id);
  if (!manga) return next(new AppError("Manga not found", 404));

  req.manga = manga;
  next();
});

exports.chapter = catchAsync(async (req, _, next) => {
  if (!isInteger(req.params.id)) return next(new AppError("Chapter ID must be a valid integer", 406));

  const chapter = await Manga.Chapter.findByPk(req.params.id);
  if (!chapter) return next(new AppError("Chapter not found", 404));

  req.chapter = chapter;
  next();
});
