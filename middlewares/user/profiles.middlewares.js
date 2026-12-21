const { Op } = require("sequelize");
const Profile = require("../../models/profile.models");
const services = require("../../services");
const AppError = require("../../utils/appError");
const catchAsync = require("../../utils/catchAsync");

const NAME_MIN = 2;
const NAME_MAX = 24;

// Carga el perfil de :id SOLO si es de esta cuenta: nadie toca los perfiles de otra.
exports.own = catchAsync(async (req, _, next) => {
  const profile = await Profile.Profiles.findOne({
    where: { id: Number(req.params.id) || 0, accountId: req.sessionAccount.id },
  });

  if (!profile) {
    return next(new AppError(`Profile not found`, 404));
  }

  req.target = profile;

  next();
});

const cleanName = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

// Dos perfiles de una cuenta no se llaman igual (sin distinguir mayusculas).
const taken = async (accountId, name, except) =>
  Boolean(await Profile.Profiles.findOne({
    where: {
      accountId,
      nickname: { [Op.iLike]: name.replace(/[\\%_]/g, "\\$&") },
      ...(except ? { id: { [Op.ne]: except } } : {}),
    },
    attributes: ["id"],
  }));

const checkName = async (req, name, except) => {
  if (name.length < NAME_MIN || name.length > NAME_MAX) {
    throw new AppError(`The name must be between ${NAME_MIN} and ${NAME_MAX} characters`, 406);
  }

  if (await taken(req.sessionAccount.id, name, except)) {
    throw new AppError(`You already have a profile with that name`, 409);
  }
};

const pinOf = (value) => {
  if (!services.profiles.PIN.test(String(value ?? ""))) {
    throw new AppError(`The PIN must be 4 digits`, 406);
  }

  return String(value);
};

// Perfil nuevo: nombre, si es infantil y, si se quiere, un PIN. Cabe segun el plan.
exports.create = catchAsync(async (req, _, next) => {
  const name = cleanName(req.body.nickname);
  await checkName(req, name);

  const max = services.entitlements.forAuthority(req.sessionAccount.authority).profiles;
  const count = await Profile.Profiles.count({ where: { accountId: req.sessionAccount.id } });

  if (count >= max) {
    return next(new AppError(`Your plan allows up to ${max} profile${max === 1 ? "" : "s"}`, 403, "PROFILE_LIMIT"));
  }

  req.payload = {
    nickname: name,
    isKids: req.body.isKids === true,
    ...(req.body.pin ? { pin: pinOf(req.body.pin) } : {}),
  };

  next();
});

// Editar nombre, infantil y PIN. Si el perfil ya tiene PIN, cambiarlo o quitarlo pide el actual
// (`currentPin`); `pin: null` lo quita.
exports.update = catchAsync(async (req, _, next) => {
  const payload = {};

  if (req.body.nickname !== undefined) {
    payload.nickname = cleanName(req.body.nickname);
    await checkName(req, payload.nickname, req.target.id);
  }

  if (req.body.isKids !== undefined) {
    if (typeof req.body.isKids !== "boolean") return next(new AppError(`Invalid value`, 406));
    if (req.body.isKids && req.target.isMain) {
      return next(new AppError(`The main profile cannot be a kids profile`, 406));
    }
    payload.isKids = req.body.isKids;
  }

  if (req.body.pin !== undefined) {
    payload.pin = req.body.pin === null ? null : pinOf(req.body.pin);
    payload.currentPin = req.body.currentPin;
  }

  if (!Object.keys(payload).length) {
    return next(new AppError(`No valid fields to update`, 406));
  }

  req.payload = payload;

  next();
});
