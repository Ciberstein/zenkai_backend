const Stripe = require("stripe");
const Billing = require("../../models/billing.models");
const LOG_ACTIONS = require("../../utils/log.actions");
const entitlements = require("./entitlements.service");
const billingMail = require("./billing.mail");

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

  // Que ha cambiado respecto a lo que habia, para avisar solo una vez por cada cambio.
  const before = row && { status: row.status, cancel: row.cancelAtPeriodEnd, source: row.source, grants: entitlements.grants({ ...row.dataValues, plan }) };

  if (row) await row.update(values);
  else await Billing.Subscription.create({ accountId, ...values });

  const notice = (() => {
    if (status === "canceled") return before?.status !== "canceled" ? "ended" : null;
    if (status === "past_due") return before?.status !== "past_due" ? "pastDue" : null;
    if (status === "active" || status === "trialing") {
      if (!before || before.source !== "stripe" || !before.grants || ["canceled", "expired"].includes(before.status)) return "started";
      if (values.cancelAtPeriodEnd && !before.cancel) return "canceling";
    }
    return null;
  })();

  if (notice) billingMail.notify(notice, { accountId, plan: plan.name, until: end });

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

// Deja el precio de un plan e intervalo en `cents`. Stripe no deja editar un precio: se crea uno nuevo,
// se le pasa la lookup_key y se archiva el anterior (las suscripciones que ya lo usan siguen cobrandose
// a ese importe; solo las nuevas usan el nuevo). Devuelve el id del precio vigente.
const setPrice = async ({ plan, interval, cents, currency }) => {
  const api = stripe();
  const lookup = `zenkai_${plan.code}_${interval}`;
  const other = `zenkai_${plan.code}_${interval === "month" ? "year" : "month"}`;
  const oldId = interval === "year" ? plan.stripeYearlyPriceId : plan.stripeMonthlyPriceId;

  const [existing] = (await api.prices.list({ lookup_keys: [lookup], active: true, limit: 1 })).data;
  if (existing && existing.unit_amount === cents && existing.currency === currency) return existing.id;

  // El producto se comparte entre mensual y anual: se reutiliza el que ya tenga alguno de los dos.
  const [sibling] = existing ? [] : (await api.prices.list({ lookup_keys: [other], limit: 1 })).data;
  const product = existing?.product ?? sibling?.product ?? (await api.products.create({
    name: `ZENKAI ${plan.name}`,
    metadata: { plan: plan.code },
  })).id;

  const price = await api.prices.create({
    product: idOf(product),
    currency,
    unit_amount: cents,
    recurring: { interval },
    lookup_key: lookup,
    transfer_lookup_key: true,
    metadata: { plan: plan.code, interval },
  });

  const previous = existing?.id ?? oldId;
  if (previous && previous !== price.id) await api.prices.update(previous, { active: false }).catch(() => {});

  return price.id;
};

module.exports = { stripe, sync, handle, claim, release, setPrice, LOG_ACTIONS };
