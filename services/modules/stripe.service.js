const Stripe = require("stripe");
const Billing = require("../../models/billing.models");
const LOG_ACTIONS = require("../../utils/log.actions");

let client = null;

// Cliente perezoso: sin STRIPE_SECRET_KEY el backend arranca igual y solo falla quien lo use.
const stripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) throw Object.assign(new Error("Stripe is not configured"), { statusCode: 503, isOperational: true });
  return (client ??= new Stripe(process.env.STRIPE_SECRET_KEY));
};

// Estado de Stripe -> estado propio. `incomplete` (primer pago sin completar) no concede nada.
const STATUS = {
  active: "active",
  trialing: "trialing",
  past_due: "past_due",
  unpaid: "expired",
  paused: "expired",
  canceled: "canceled",
  incomplete_expired: "canceled",
};

const secs = (value) => (value ? new Date(value * 1000) : null);

// Fin del periodo pagado. Las versiones recientes de la API lo dan por item; las anteriores, en la suscripcion.
const periodEnd = (sub) => sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end;
const periodStart = (sub) => sub.items?.data?.[0]?.current_period_start ?? sub.current_period_start;

const idOf = (value) => (typeof value === "string" ? value : value?.id ?? null);

// Deja la fila de suscripcion igual que la de Stripe. Siempre se llama con la suscripcion recien leida
// de Stripe (no con el payload del evento), asi un evento tardio o repetido no puede dejar un estado viejo.
const sync = async (sub) => {
  const status = STATUS[sub.status];
  if (!status) return null;

  const price = sub.items?.data?.[0]?.price;
  const plan = await Billing.Plan.findOne({
    where: { [require("sequelize").Op.or]: [{ stripeMonthlyPriceId: price?.id ?? "" }, { stripeYearlyPriceId: price?.id ?? "" }] },
  });
  if (!plan) throw new Error(`No plan matches Stripe price ${price?.id}`);

  const customer = idOf(sub.customer);
  const interval = price?.recurring?.interval === "year" ? "year" : "month";

  let row = await Billing.Subscription.findOne({ where: { stripeSubscriptionId: sub.id } });
  const accountId = Number(sub.metadata?.accountId) || row?.accountId;

  if (!accountId) return null;

  row ??= await Billing.Subscription.findOne({ where: { accountId } });

  // Cancelada ya: el acceso acaba cuando acabo la suscripcion, no al final del periodo que se pago.
  const end = status === "canceled" && sub.ended_at
    ? new Date(Math.min(secs(periodEnd(sub))?.getTime() ?? Infinity, sub.ended_at * 1000))
    : secs(periodEnd(sub)) ?? new Date();

  const values = {
    planId: plan.id,
    interval,
    status,
    source: "stripe",
    currentPeriodStart: secs(periodStart(sub)),
    currentPeriodEnd: end,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end || sub.cancel_at),
    canceledAt: secs(sub.canceled_at),
    stripeCustomerId: customer,
    stripeSubscriptionId: sub.id,
  };

  if (row) await row.update(values);
  else await Billing.Subscription.create({ accountId, ...values });

  return { accountId, status, plan: plan.code };
};

const subscriptionOf = (invoice) =>
  idOf(invoice.subscription ?? invoice.parent?.subscription_details?.subscription);

// Aplica un evento ya verificado. Cada rama vuelve a leer la suscripcion en Stripe.
const handle = async (event) => {
  const object = event.data.object;
  let id = null;

  switch (event.type) {
    case "checkout.session.completed":
      if (object.mode !== "subscription") return null;
      id = idOf(object.subscription);
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      id = object.id;
      break;
    case "invoice.paid":
    case "invoice.payment_failed":
      id = subscriptionOf(object);
      break;
    default:
      return null;
  }

  if (!id) return null;

  return sync(await stripe().subscriptions.retrieve(id));
};

// Registra el evento; devuelve false si ya estaba (reintento o duplicado de Stripe).
const claim = async (event) => {
  try {
    await Billing.WebhookEvent.create({ id: event.id, type: event.type });
    return true;
  } catch (err) {
    if (err.name === "SequelizeUniqueConstraintError") return false;
    throw err;
  }
};

const release = (event) => Billing.WebhookEvent.destroy({ where: { id: event.id } });

module.exports = { stripe, sync, handle, claim, release, LOG_ACTIONS };
