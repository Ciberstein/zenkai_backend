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

// ─── Facturacion ──────────────────────────────────────────────────────────────

const stripeSubscription = async (accountId) => {
  const row = await Billing.Subscription.findOne({ where: { accountId }, include: [{ model: Billing.Plan, as: "plan" }] });
  return row?.source === "stripe" && row.stripeSubscriptionId ? row : null;
};

// Tarjeta con la que se cobra: la de la suscripcion o, si no tiene, la predeterminada del cliente.
const card = async (api, row) => {
  const sub = await api.subscriptions.retrieve(row.stripeSubscriptionId, { expand: ["default_payment_method"] });
  let method = sub.default_payment_method;

  if (!method?.card) {
    const customer = await api.customers.retrieve(row.stripeCustomerId, { expand: ["invoice_settings.default_payment_method"] });
    method = customer.invoice_settings?.default_payment_method;
  }

  return method?.card
    ? { brand: method.card.brand, last4: method.card.last4, expMonth: method.card.exp_month, expYear: method.card.exp_year }
    : null;
};

// Tarjeta e historial de facturas (las ultimas 12) de la suscripcion de Stripe.
exports.overview = catchAsync(async (req, res) => {
  const row = await stripeSubscription(req.sessionAccount.id);
  if (!row) return res.status(200).send({ paymentMethod: null, invoices: [] });

  const api = services.stripe.stripe();

  const [paymentMethod, invoices] = await Promise.all([
    card(api, row).catch(() => null),
    api.invoices.list({ customer: row.stripeCustomerId, limit: 12 }),
  ]);

  return res.status(200).send({
    paymentMethod,
    invoices: invoices.data
      .filter((invoice) => invoice.status !== "draft")
      .map((invoice) => ({
        id: invoice.id,
        number: invoice.number,
        date: new Date(invoice.created * 1000),
        amount: invoice.status === "paid" ? invoice.amount_paid : invoice.amount_due,
        currency: invoice.currency,
        status: invoice.status,
        url: invoice.hosted_invoice_url,
        pdf: invoice.invoice_pdf,
      })),
  });
});

// Cancelar o reanudar: se conserva el acceso hasta el final del periodo pagado. Se vuelve a leer la
// suscripcion para que la respuesta ya refleje el cambio sin esperar al webhook (que llegara igual).
const toggle = (cancel) => catchAsync(async (req, res, next) => {
  const row = await stripeSubscription(req.sessionAccount.id);
  if (!row) return next(new AppError(`No active subscription to change`, 404));

  const updated = await services.stripe.stripe().subscriptions.update(row.stripeSubscriptionId, { cancel_at_period_end: cancel });
  await services.stripe.sync(updated);

  const fresh = await Billing.Subscription.findOne({ where: { accountId: row.accountId }, include: [{ model: Billing.Plan, as: "plan" }] });

  return res.status(200).send(services.entitlements.summary(fresh));
});

exports.cancel = toggle(true);
exports.resume = toggle(false);
