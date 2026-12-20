const Billing = require("../../models/billing.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const AppError = require("../../utils/appError");
const LOG_ACTIONS = require("../../utils/log.actions");

const dto = (plan) => ({
  code: plan.code,
  name: plan.name,
  currency: plan.currency,
  monthlyAmount: plan.monthlyAmount,
  yearlyAmount: plan.yearlyAmount,
  synced: {
    month: Boolean(plan.stripeMonthlyPriceId),
    year: Boolean(plan.stripeYearlyPriceId),
  },
  active: plan.active,
});

exports.plans = catchAsync(async (_, res) => {
  const plans = await Billing.Plan.findAll({ order: [["sortOrder", "ASC"]] });

  return res.status(200).send({ data: plans.map(dto), stripe: Boolean(process.env.STRIPE_SECRET_KEY) });
});

// Cambia los precios de un plan. Los importes llegan en centavos (null = no ofrecer ese intervalo).
// Cada importe distinto crea un precio nuevo en Stripe y archiva el anterior; los suscriptores
// actuales conservan el suyo. La moneda no se cambia aqui: un plan cobra siempre en la misma.
exports.update = catchAsync(async (req, res, next) => {
  const plan = await Billing.Plan.findOne({ where: { code: req.params.code } });
  if (!plan) return next(new AppError(`Plan not found`, 404));

  const body = req.body ?? {};
  const values = {};

  for (const [field, interval, id] of [["monthlyAmount", "month", "stripeMonthlyPriceId"], ["yearlyAmount", "year", "stripeYearlyPriceId"]]) {
    if (!(field in body)) continue;

    const cents = body[field];
    if (cents !== null && (!Number.isInteger(cents) || cents < 50 || cents > 10_000_000)) {
      return next(new AppError(`${field} must be a whole number of cents (50 or more) or null`, 406));
    }

    if (cents === plan[field] && (cents === null || plan[id])) continue;

    if (cents === null) {
      // Se deja de ofrecer: se archiva el precio y el plan ya no lo muestra. No se cancela a nadie.
      if (plan[id]) await services.stripe.stripe().prices.update(plan[id], { active: false }).catch(() => {});
      Object.assign(values, { [field]: null, [id]: null });
    } else {
      const price = await services.stripe.setPrice({ plan, interval, cents, currency: plan.currency });
      Object.assign(values, { [field]: cents, [id]: price });
    }
  }

  if (Object.keys(values).length) {
    await plan.update(values);

    services.logger.fromRequest(req, {
      action: LOG_ACTIONS.PLAN_PRICE,
      meta: { plan: plan.code, monthlyAmount: plan.monthlyAmount, yearlyAmount: plan.yearlyAmount },
    });
  }

  return res.status(200).send(dto(plan));
});
