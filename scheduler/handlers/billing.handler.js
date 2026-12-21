const { Op } = require("sequelize");
const Billing = require("../../models/billing.models");
const entitlements = require("../../services/modules/entitlements.service");
const stripe = require("../../services/modules/stripe.service");
const billingMail = require("../../services/modules/billing.mail");

const LIVE = ["active", "trialing", "past_due"];

// Suscripciones que dicen estar vigentes pero cuyo periodo (y la gracia) ya paso.
const overdue = async () => {
  const rows = await Billing.Subscription.findAll({
    where: { status: { [Op.in]: LIVE }, currentPeriodEnd: { [Op.lt]: new Date() } },
    include: [{ model: Billing.Plan, as: "plan" }],
  });

  return rows.filter((row) => !entitlements.grants(row));
};

const pending = async () => (await overdue()).length > 0;

// Pone al dia lo que ningun evento ha cerrado:
//  - Manuales (concedidas por un admin): al vencer pasan a `expired` y se avisa al usuario.
//  - De Stripe: nunca se caducan "a ojo" (un webhook perdido dejaria sin plan a quien paga): se vuelve
//    a leer la suscripcion en Stripe y se aplica lo que diga. Ese cambio avisa por si mismo si procede.
const expire = async () => {
  const rows = await overdue();
  let expired = 0;
  let resynced = 0;

  for (const row of rows) {
    if (row.source === "manual") {
      await row.update({ status: "expired" });
      await billingMail.notify("ended", { accountId: row.accountId, plan: row.plan.name });
      expired += 1;
    } else if (row.stripeSubscriptionId && process.env.STRIPE_SECRET_KEY) {
      try {
        await stripe.sync(await stripe.stripe().subscriptions.retrieve(row.stripeSubscriptionId));
        resynced += 1;
      } catch { /* se reintenta en la siguiente ronda */ }
    }
  }

  return { processed: expired + resynced, message: `${expired} caducadas, ${resynced} resincronizadas con Stripe` };
};

module.exports = { expire, pending };
