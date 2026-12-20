const Billing = require("../../models/billing.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const AppError = require("../../utils/appError");

const back = (path) => `${process.env.FRONTEND_DOMAIN}${path}`;

const current = (accountId) => Billing.Subscription.findOne({ where: { accountId } });

// Abre Stripe Checkout para contratar un plan. Devuelve la URL a la que hay que mandar al usuario;
// el plan se activa cuando llega el webhook, no al volver de Checkout.
exports.checkout = catchAsync(async (req, res, next) => {
  const { plan: code, interval } = req.body ?? {};
  if (!["month", "year"].includes(interval)) return next(new AppError(`Interval must be month or year`, 406));

  const plan = await Billing.Plan.findOne({ where: { code: String(code ?? ""), active: true } });
  const price = interval === "year" ? plan?.stripeYearlyPriceId : plan?.stripeMonthlyPriceId;
  if (!price) return next(new AppError(`Plan not available`, 404));

  const account = req.sessionAccount;
  const existing = await current(account.id);

  // Quien ya paga por Stripe cambia de plan o cancela desde el portal, no contratando otra vez.
  if (existing?.source === "stripe" && existing.stripeSubscriptionId && ["active", "trialing", "past_due"].includes(existing.status)) {
    return next(new AppError(`Already subscribed; manage it from the billing portal`, 409));
  }

  const session = await services.stripe.stripe().checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price, quantity: 1 }],
    client_reference_id: String(account.id),
    ...(existing?.stripeCustomerId ? { customer: existing.stripeCustomerId } : { customer_email: account.email }),
    subscription_data: { metadata: { accountId: String(account.id) } },
    allow_promotion_codes: true,
    success_url: back(`/settings?seccion=subscription&pago=ok`),
    cancel_url: back(`/settings?seccion=subscription&pago=cancelado`),
  });

  return res.status(200).send({ url: session.url });
});

// Portal de Stripe: cambiar de plan, metodo de pago, ver facturas, cancelar o reanudar.
exports.portal = catchAsync(async (req, res, next) => {
  const existing = await current(req.sessionAccount.id);
  if (!existing?.stripeCustomerId) return next(new AppError(`No billing account yet`, 404));

  const session = await services.stripe.stripe().billingPortal.sessions.create({
    customer: existing.stripeCustomerId,
    return_url: back(`/settings?seccion=subscription`),
  });

  return res.status(200).send({ url: session.url });
});
