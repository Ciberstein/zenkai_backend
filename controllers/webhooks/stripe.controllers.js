const services = require("../../services");
const LOG_ACTIONS = require("../../utils/log.actions");

// Webhook de Stripe. Responde 400 si la firma no cuadra, 200 si lo proceso (o ya lo habia hecho)
// y 500 si algo fallo de nuestra parte: asi Stripe reintenta, y el evento se libera para poder repetirse.
exports.receive = async (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return res.status(503).send({ message: "Webhook not configured" });

  let event;

  try {
    event = services.stripe.stripe().webhooks.constructEvent(req.body, req.headers["stripe-signature"], secret);
  } catch {
    return res.status(400).send({ message: "Invalid signature" });
  }

  try {
    if (!(await services.stripe.claim(event))) return res.status(200).send({ received: true, duplicate: true });
  } catch (err) {
    return res.status(500).send({ message: err.message });
  }

  try {
    const result = await services.stripe.handle(event);

    if (result) {
      services.logger.write({ actorId: null, targetId: result.accountId, action: LOG_ACTIONS.SUBSCRIPTION_SYNC, meta: { event: event.type, status: result.status, plan: result.plan } });
    }

    return res.status(200).send({ received: true });
  } catch (err) {
    await services.stripe.release(event).catch(() => {});
    console.error(`[stripe webhook] ${event.type}: ${err.message}`);
    return res.status(500).send({ message: "Webhook handler failed" });
  }
};
