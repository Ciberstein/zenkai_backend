const Accounts = require("../../models/accounts.models");
const Profile = require("../../models/profile.models");
const Library = require("../../models/library.models");
const Anime = require("../../models/anime.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const AppError = require("../../utils/appError");
const LOG_ACTIONS = require("../../utils/log.actions");

// Ficha de un perfil: la del que se esta usando o, con :id, la de otro (sus favoritos son visibles).
exports.profile = catchAsync(async (req, res, next) => {
  const id = Number(req.params.id ?? req.profile.id);

  const profile = await Profile.Profiles.findOne({
    where: { id: id || 0 },
    include: [
      { model: Accounts.Account, as: "account", attributes: ["id", "username", "authority", "createdAt"] },
      {
        as: 'favorites',
        model: Library.Favorite,
        attributes: ["id"],
        include: [{
          as: 'anime',
          model: Anime.Anime,
          attributes: ["id", "malId", "slug", "title", "image"],
        }],
      },
    ],
  });

  if (!profile) {
    return next(new AppError(`Profile not found`, 404));
  }

  const { account, favorites, ...data } = profile.toJSON();

  return res.status(200).send({ ...account, profile: data, favorites });
});

// Foto de perfil: se sube a Cloudinary (zenkai/avatars), se guarda su URL y se borra la anterior.
// El recorte cuadrado lo hace el navegador; aqui solo se limita el tamano (512 px como mucho).
exports.avatar = catchAsync(async (req, res) => {
  if (!services.cloudinary.enabled()) {
    // 501 y no 503: el interceptor del frontend cierra la sesion con cualquier 503.
    throw new AppError(`Image uploads are not configured`, 501);
  }

  const profile = req.target ?? req.profile;

  let url;

  try {
    url = await services.cloudinary.upload(req.file.buffer, "avatars", { width: 512, height: 512, crop: "limit", quality: "auto" });
  } catch (err) {
    console.error(`[cloudinary] upload failed: ${err.message}`);
    throw new AppError(`The image could not be uploaded, try again`, 502);
  }

  const previous = profile.avatar;

  await profile.update({ avatar: url });
  await services.cloudinary.destroy(previous);

  services.logger.fromRequest(req, { action: LOG_ACTIONS.ACCOUNT_UPDATE, meta: { fields: ["avatar"] } });

  return res.status(200).send(profile);
});

exports.removeAvatar = catchAsync(async (req, res) => {
  const profile = req.target ?? req.profile;
  const previous = profile.avatar;

  await profile.update({ avatar: null });
  await services.cloudinary.destroy(previous);

  services.logger.fromRequest(req, { action: LOG_ACTIONS.ACCOUNT_UPDATE, meta: { fields: ["avatar"] } });

  return res.status(200).send(profile);
});

exports.update = catchAsync(async (req, res) => {
  const profile = req.target ?? req.profile;

  // Las preferencias llegan parciales (p. ej. solo los subtitulos): se funden con las que ya hay.
  if (req.payload.preferences) {
    req.payload.preferences = { ...profile.preferences, ...req.payload.preferences };
  }

  await profile.update(req.payload);

  services.logger.fromRequest(req, {
    action: LOG_ACTIONS.ACCOUNT_UPDATE,
    meta: { fields: Object.keys(req.payload) },
  });

  return res.status(200).send(profile);
});
