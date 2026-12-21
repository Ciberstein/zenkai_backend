const Accounts = require("../../models/accounts.models");
const mail = require("./mail.service");
const templates = require("../../utils/mail.templates");
const entitlements = require("./entitlements.service");
const syslog = require("../../utils/syslog.util");

// Correos del ciclo de vida de la suscripcion. Nunca lanza: un correo caido no puede romper un
// webhook ni el trabajo programado (si el webhook fallara, Stripe lo reintentaria y repetiria lo demas).
//
//   started    alta de una suscripcion que cobra Stripe
//   pastDue    el cobro fallo; se mantienen las ventajas unos dias (GRACE_DAYS)
//   canceling  el usuario cancelo; conserva el acceso hasta el fin del periodo
//   ended      la suscripcion acabo y la cuenta vuelve al plan gratuito
const notify = async (kind, { accountId, plan, until = null }) => {
  try {
    if (!mail.enabled() || !templates.subscription[kind]) return false;

    const account = await Accounts.Account.findByPk(accountId, { attributes: ["id", "email", "username", "status"] });
    if (!account || account.status !== "active") return false;

    const base = (process.env.FRONTEND_DOMAIN ?? "").replace(/\/$/, "");
    const { subject, text, html } = templates.subscription[kind]({
      username: account.username,
      plan,
      until,
      days: entitlements.GRACE_DAYS,
      url: `${base}/settings?seccion=subscription`,
    });

    const result = await mail.send({ to: account.email, subject, text, html });
    if (!result.ok) syslog.fail("Billing mail", `${kind} → cuenta ${accountId}: ${result.error}`);

    return result.ok;
  } catch (err) {
    syslog.fail("Billing mail", `${kind}: ${err.message}`);
    return false;
  }
};

module.exports = { notify };
