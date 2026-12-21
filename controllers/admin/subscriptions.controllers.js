const Billing = require("../../models/billing.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const AppError = require("../../utils/appError");
const LOG_ACTIONS = require("../../utils/log.actions");

const load = (accountId) =>
  Billing.Subscription.findOne({ where: { accountId }, include: [{ model: Billing.Plan, as: "plan" }] });

exports.get = catchAsync(async (req, res) => {
  return res.status(200).send(services.entitlements.summary(await load(req.account.id)));
});

// Concede un plan a mano durante N dias (cortesia, compensacion, pruebas). No se renueva ni cobra:
// al vencer, la cuenta vuelve a su rol de siempre. No sirve sobre una suscripcion que cobra Stripe.
exports.grant = catchAsync(async (req, res, next) => {
  const { plan: code, days } = req.body ?? {};
  const length = Number(days);

  if (!Number.isInteger(length) || length < 1 || length > 3650) {
    return next(new AppError(`Days must be a whole number between 1 and 3650`, 406));
  }

  const plan = await Billing.Plan.findOne({ where: { code: String(code ?? ""), active: true } });
  if (!plan) return next(new AppError(`Plan not found`, 404));

  const current = await load(req.account.id);

  if (current?.source === "stripe" && services.entitlements.grants(current)) {
    return next(new AppError(`This account pays through Stripe; manage it from there`, 409));
  }

  const now = new Date();
  const values = {
    planId: plan.id,
    interval: "month",
    status: "active",
    source: "manual",
    currentPeriodStart: now,
    currentPeriodEnd: new Date(now.getTime() + length * 86_400_000),
    cancelAtPeriodEnd: true,
    canceledAt: null,
    stripeCustomerId: current?.stripeCustomerId ?? null,
    stripeSubscriptionId: null,
  };

  if (current) await current.update(values);
  else await Billing.Subscription.create({ accountId: req.account.id, ...values });

  services.logger.fromRequest(req, {
    action: LOG_ACTIONS.SUBSCRIPTION_GRANT,
    targetId: req.account.id,
    meta: { plan: plan.code, days: length },
  });

  return res.status(200).send(services.entitlements.summary(await load(req.account.id)));
});

exports.revoke = catchAsync(async (req, res, next) => {
  const current = await load(req.account.id);

  if (!current) return next(new AppError(`The account has no subscription`, 404));

  if (current.source === "stripe") {
    return next(new AppError(`This account pays through Stripe; cancel it from there`, 409));
  }

  await current.destroy();

  services.logger.fromRequest(req, { action: LOG_ACTIONS.SUBSCRIPTION_REVOKE, targetId: req.account.id });

  return res.status(200).send({ message: "Subscription removed" });
});
