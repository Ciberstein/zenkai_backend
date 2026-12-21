const Accounts = require("../../models/accounts.models");
const Profile = require("../../models/profile.models");
const Billing = require("../../models/billing.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const LOG_ACTIONS = require("../../utils/log.actions");
const { hash } = require("../../utils/hash.util");

exports.account = catchAsync(async (req, res) => {
  const account = await Accounts.Account.findOne({
    where: { id: req.sessionAccount.id },
    attributes: ["id", "email", "username", "authority", "status", "verified", "lastLogin", "createdAt", "twoFactorEnabled"],
    include: [
      { model: Profile.Profiles, as: "profiles" },
      { model: Billing.Subscription, as: "subscription", include: [{ model: Billing.Plan, as: "plan" }] },
    ],
  });

  // `authority` sale ya como rol efectivo (el de la cuenta o el del plan vigente), y con el las
  // capacidades concretas: el frontend decide con ellas, no comparando roles.
  const authority = services.entitlements.effectiveAuthority(account, account.subscription);

  const { profiles, ...data } = account.toJSON();

  // Un perfil infantil nunca ve contenido +18, aunque el plan lo incluya.
  const entitlements = services.entitlements.forAuthority(authority);
  if (req.profile.isKids) entitlements.adult = false;

  return res.status(200).send({
    ...data,
    authority,
    // `profile` es el que se esta usando; `profiles` son todos los de la cuenta (para el selector).
    profile: req.profile,
    profiles: profiles
      .sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.id - b.id)
      .map((item) => ({ ...item, active: item.id === req.profile.id })),
    // Sin perfil elegido (el principal tiene PIN): el cliente debe mostrar el selector.
    profileLocked: req.profileLocked,
    subscription: services.entitlements.summary(account.subscription),
    entitlements,
  });
});

exports.password = catchAsync(async (req, res) => {
  const { account } = req;

  await account.update({ password: await hash(req.body.password) });

  // Every other device is logged out: the refresh tokens in the table are the
  // only way to mint a new access token, so dropping them ends those sessions.
  await Accounts.Session.destroy({ where: { accountId: account.id } });
  await Accounts.TrustedDevice.destroy({ where: { accountId: account.id } });

  await services.auth.revoke(res, req.cookies?.[services.auth.REFRESH_COOKIE]);

  services.logger.fromRequest(req, { action: LOG_ACTIONS.ACCOUNT_PASSWORD });

  return res.status(200).send({ message: "Password updated, please login again" });
});
