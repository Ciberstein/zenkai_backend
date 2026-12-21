const Profile = require("../../models/profile.models");
const Library = require("../../models/library.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const AppError = require("../../utils/appError");

const LIST_ORDER = [["isMain", "DESC"], ["id", "ASC"]];

const list = (accountId) => Profile.Profiles.findAll({ where: { accountId }, order: LIST_ORDER });

// Error de PIN con su codigo (el cliente distingue "falta", "mal" y "bloqueado").
const pinError = (state) => {
  if (state === "locked") return new AppError(`Too many attempts, try again in a few minutes`, 429, "PIN_LOCKED");
  return new AppError(`Wrong PIN`, 403, state === "missing" ? "PIN_REQUIRED" : "PIN_WRONG");
};

// Comprueba el PIN de un perfil o lanza el error que toque.
const guard = async (profile, pin) => {
  if (!profile.hasPin) return;

  const state = pin === undefined || pin === null || pin === "" ? "missing" : await services.profiles.verify(profile, pin);

  if (state !== "ok") throw pinError(state);
};

// Mis perfiles, con cual es el que se esta usando y los que admite el plan.
exports.list = catchAsync(async (req, res) => {
  const profiles = await list(req.sessionAccount.id);

  return res.status(200).send({
    data: profiles.map((profile) => ({ ...profile.toJSON(), active: profile.id === req.profile.id })),
    active: req.profile.id,
    max: services.entitlements.forAuthority(req.sessionAccount.authority).profiles,
  });
});

exports.create = catchAsync(async (req, res) => {
  const { pin, ...fields } = req.payload;
  const profile = await Profile.Profiles.create({ accountId: req.sessionAccount.id, ...fields });

  if (pin) await profile.update({ pinHash: services.profiles.hashPin(pin) });

  return res.status(201).send(profile);
});

exports.update = catchAsync(async (req, res) => {
  const { pin, currentPin, ...fields } = req.payload;
  const profile = req.target;

  if (pin !== undefined) {
    await guard(profile, currentPin);
    fields.pinHash = pin === null ? null : services.profiles.hashPin(pin);
  }

  await profile.update(fields);

  return res.status(200).send(profile);
});

// Eliminar borra tambien su lista, favoritos, historial, valoraciones y comentarios. El principal
// no se elimina; si se elimina el que se estaba usando, se vuelve al principal.
exports.remove = catchAsync(async (req, res) => {
  const profile = req.target;

  if (profile.isMain) throw new AppError(`The main profile cannot be deleted`, 403);

  await guard(profile, req.body?.pin);

  await profile.destroy();

  if (profile.id === req.profile.id) {
    await services.profiles.select(res, req.sessionAccount, req.sessionAccount.profile, req.sessionFamily);
  }

  return res.status(200).send({ message: "Profile deleted" });
});

// Elegir el perfil con el que se usa este navegador. Pide el PIN del perfil, o el del principal si
// se sale de un perfil infantil a uno normal (asi un menor no puede salirse solo).
exports.select = catchAsync(async (req, res) => {
  const target = req.target;
  const leavingKids = req.profile.isKids && !target.isKids;

  let guarded = target;

  if (leavingKids) {
    const main = await Profile.Profiles.findOne({ where: { accountId: req.sessionAccount.id, isMain: true } });
    if (main?.hasPin) guarded = main;
  }

  if (target.id !== req.profile.id || leavingKids || req.profileLocked) await guard(guarded, req.body?.pin);

  await services.profiles.select(res, req.sessionAccount, target, req.sessionFamily);

  return res.status(200).send(target);
});

// Sin tocar la cuenta: cuantos datos tiene un perfil (para avisar antes de borrarlo).
exports.usage = catchAsync(async (req, res) => {
  const where = { profileId: req.target.id };

  const [watchlist, favorites, history] = await Promise.all([
    Library.Watchlist.count({ where }),
    Library.Favorite.count({ where }),
    Library.History.count({ where }),
  ]);

  return res.status(200).send({ watchlist, favorites, history });
});
