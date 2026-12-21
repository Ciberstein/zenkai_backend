const Manga = require("../../models/manga.models");
const AppError = require("../../utils/appError");
const catchAsync = require("../../utils/catchAsync");
const { isInteger } = require("../../utils/validators");
const { canViewAdult } = require("../../utils/roles");
const { mangaAllowed } = require("../../utils/kids.util");

// Igual que con anime: el +18 es una biblioteca aparte y, sin el rol (o en un perfil infantil), se
// responde como si la obra no existiera (404, no 403).

// Resuelve :malId contra el espejo local. Que no este no es error: puede ser una entrada nueva de MAL
// y el controller la pide en vivo y la guarda.
exports.manga = catchAsync(async (req, _, next) => {
  const { malId } = req.params;

  if (!isInteger(malId)) {
    return next(new AppError(`Manga ID must be a valid integer`, 406));
  }

  req.malId = Number(malId);
  req.manga = await Manga.Manga.findOne({
    where: { malId: req.malId },
    include: [{ model: Manga.Genre, as: "genres", attributes: ["id", "name", "slug"], through: { attributes: [] } }],
  });

  if (req.manga && !req.manga.visible) {
    return next(new AppError(`Manga not found`, 404));
  }

  if (req.manga && (req.manga.adult && !canViewAdult(req.sessionAccount) || !mangaAllowed(req.manga, req.sessionAccount))) {
    return next(new AppError(`Manga not found`, 404));
  }

  next();
});

// El registro local es obligatorio: lo piden los endpoints que sirven capitulos.
exports.local = catchAsync(async (req, _, next) => {
  if (!req.manga) {
    return next(new AppError(`This title is not available to read yet`, 404));
  }

  next();
});

exports.chapterNumber = (req, _, next) => {
  const number = Number(req.params.number);

  if (!/^\d+(\.\d+)?$/.test(req.params.number) || !Number.isFinite(number)) {
    return next(new AppError(`Chapter number must be a valid number`, 406));
  }

  req.number = number;
  next();
};
