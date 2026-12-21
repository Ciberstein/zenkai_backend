const AppError = require("../../utils/appError");
const catchAsync = require("../../utils/catchAsync");
const demo = require("../../services/modules/demo.service");

// Datos de la cuenta demo para mostrarlos en el login. Es publico a proposito.
exports.credentials = catchAsync(async (_, res, next) => {
  const data = await demo.credentials();

  if (!data) return next(new AppError(`Demo account is not available`, 404));

  res.set("Cache-Control", "no-store");
  return res.status(200).send(data);
});
