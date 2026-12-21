const Accounts = require("../../models/accounts.models");
const Profile = require("../../models/profile.models");
const Billing = require("../../models/billing.models");
const services = require("../../services");
const AppError = require("../../utils/appError");
const catchAsync = require("../../utils/catchAsync");
const { verifyJWT } = require("../../utils/jwt");

// Devuelve la cuenta dueña del token, o null si la sesion del token ya se cerro.
const load = async (req, token) => {
  const { id, sid } = verifyJWT(token);

  if (!(await services.auth.alive(id, sid))) return { account: null, sid };

  const account = await Accounts.Account.findOne({
    where: { id },
    attributes: ["id", "email", "username", "authority", "status", "verified"],
    include: [
      { model: Profile.Profiles, as: "profile" },
      { model: Billing.Subscription, as: "subscription", include: [{ model: Billing.Plan, as: "plan" }] },
    ],
  });

  if (account) {
    // El rol efectivo (el de la cuenta o el del plan vigente, el mayor) se escribe directamente en
    // los datos y no con set(): asi no queda marcado como cambio ni se guarda en la base por error.
    account.dataValues.authority = services.entitlements.effectiveAuthority(account, account.subscription);

    // Una cuenta tiene varios perfiles: `account.profile` pasa a ser el que se usa ahora (el de la
    // cookie, o el principal), asi todo lo que ya leia `sessionAccount.profile` sigue valiendo.
    const { profile, locked } = await services.profiles.resolve(account, req.cookies?.[services.auth.PROFILE_COOKIE], sid);

    if (profile) {
      account.profile = profile;
      account.dataValues.profile = profile;
    }

    account.dataValues.profileLocked = locked;
  }

  return { account, sid };
};

// Hard gate: everything under /me and /admin goes through here.
exports.protect = catchAsync(async (req, _, next) => {
  const token = req.cookies?.[services.auth.ACCESS_COOKIE];

  if (!token) {
    return next(new AppError(`You are not logged in`, 401));
  }

  const { account, sid } = await load(req, token);

  if (!account) {
    return next(new AppError(`The owner of this session no longer exists or it was closed`, 401));
  }

  // 503 is what the frontend axios interceptor treats as "force logout"
  // instead of trying a token refresh, which is the right outcome for a ban.
  if (account.status === 'banned') {
    return next(new AppError(`This account is suspended`, 503));
  }

  req.sessionAccount = account;
  req.sessionFamily = sid ?? null;
  req.profile = account.profile;
  req.profileLocked = Boolean(account.dataValues.profileLocked);

  next();
});

// Soft gate: public catalog endpoints use it to personalise the response
// (watchlist flags, resume position) without ever rejecting a guest.
exports.optional = catchAsync(async (req, _, next) => {
  const token = req.cookies?.[services.auth.ACCESS_COOKIE];

  if (!token) return next();

  try {
    const { account, sid } = await load(req, token);

    // Sin perfil elegido (el principal tiene PIN) se trata como invitado: nada personal.
    if (account && account.status !== 'banned' && !account.dataValues.profileLocked) {
      req.sessionAccount = account;
      req.sessionFamily = sid ?? null;
      req.profile = account.profile;
    }
  } catch { /* an invalid token is simply treated as a guest */ }

  next();
});

// Lo personal (lista, historial, ajustes del perfil...) pide haber elegido perfil cuando el
// principal esta protegido con PIN.
exports.requireProfile = (req, _, next) => {
  if (req.profileLocked) {
    return next(new AppError(`Choose a profile first`, 403, "PROFILE_LOCKED"));
  }

  next();
};

// Los perfiles infantiles no entran a lo que es de la cuenta (seguridad, facturacion, perfiles).
exports.notKids = (req, _, next) => {
  if (req.profile?.isKids) {
    return next(new AppError(`This profile cannot do that`, 403));
  }

  next();
};

// Un perfil infantil puede consultar los datos basicos de la cuenta (el cliente los necesita para
// pintar la interfaz), pero no ver sus sesiones ni cambiar nada.
exports.notKidsExceptRead = (req, res, next) => (req.method === "GET" && req.path === "/" ? next() : exports.notKids(req, res, next));

// restrictTo(ROLES.ADMIN): deja pasar a esa autoridad o a una mayor.
exports.restrictTo = (authority) => (req, _, next) => {
  if (!req.sessionAccount || req.sessionAccount.authority < authority) {
    return next(new AppError(`You do not have permission to perform this action`, 403));
  }

  next();
};
