const { Op, fn, col } = require("sequelize");
const Billing = require("../../models/billing.models");
const Accounts = require("../../models/accounts.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const AppError = require("../../utils/appError");
const LOG_ACTIONS = require("../../utils/log.actions");

const PAGE = 25;
const LIVE = ["active", "trialing", "past_due"];

// ─── Suscriptores ─────────────────────────────────────────────────────────────

// Ingreso mensual recurrente de las suscripciones que cobra Stripe y siguen renovandose
// (las que ya estan canceladas al final del periodo no cuentan). Por moneda, en centavos.
const recurring = async () => {
  const rows = await Billing.Subscription.findAll({
    where: { source: "stripe", status: { [Op.in]: LIVE }, cancelAtPeriodEnd: false },
    include: [{ model: Billing.Plan, as: "plan" }],
  });

  const mrr = {};

  for (const row of rows) {
    const amount = row.interval === "year" ? (row.plan?.yearlyAmount ?? 0) / 12 : row.plan?.monthlyAmount ?? 0;
    const currency = row.plan?.currency ?? "usd";
    mrr[currency] = Math.round((mrr[currency] ?? 0) + amount);
  }

  return mrr;
};

exports.subscribers = catchAsync(async (req, res) => {
  const where = {};
  const { status, source, plan } = req.query;
  const page = Math.max(Number(req.query.page) || 1, 1);

  if (status) where.status = String(status);
  if (source) where.source = String(source);

  const include = [
    { model: Billing.Plan, as: "plan", ...(plan ? { where: { code: String(plan) } } : {}) },
    { model: Accounts.Account, as: "account", attributes: ["id", "username", "email"] },
  ];

  const [list, counts, mrr] = await Promise.all([
    Billing.Subscription.findAndCountAll({ where, include, order: [["updatedAt", "DESC"]], limit: PAGE, offset: (page - 1) * PAGE }),
    Billing.Subscription.findAll({ attributes: ["status", [fn("COUNT", col("id")), "total"]], group: ["status"], raw: true }),
    recurring(),
  ]);

  const byStatus = Object.fromEntries(counts.map((item) => [item.status, Number(item.total)]));

  return res.status(200).send({
    data: list.rows.map((row) => ({
      id: row.id,
      accountId: row.accountId,
      username: row.account?.username ?? null,
      email: row.account?.email ?? null,
      plan: row.plan?.name ?? null,
      interval: row.interval,
      status: row.status,
      source: row.source,
      currentPeriodEnd: row.currentPeriodEnd,
      cancelAtPeriodEnd: row.cancelAtPeriodEnd,
      active: services.entitlements.grants(row),
    })),
    total: list.count,
    pages: Math.max(Math.ceil(list.count / PAGE), 1),
    stats: {
      active: (byStatus.active ?? 0) + (byStatus.trialing ?? 0),
      pastDue: byStatus.past_due ?? 0,
      canceled: byStatus.canceled ?? 0,
      expired: byStatus.expired ?? 0,
      mrr,
    },
  });
});

// ─── Cupones ──────────────────────────────────────────────────────────────────

const couponOf = (promo) => promo.promotion?.coupon ?? promo.coupon;

const describe = (coupon) => ({
  id: coupon.id,
  percentOff: coupon.percent_off ?? null,
  amountOff: coupon.amount_off ?? null,
  currency: coupon.currency ?? null,
  duration: coupon.duration,
  months: coupon.duration_in_months ?? null,
});

// Codigos promocionales (los que el usuario escribe en Checkout) con su descuento y usos.
exports.coupons = catchAsync(async (_, res) => {
  const api = services.stripe.stripe();
  const codes = await api.promotionCodes.list({ limit: 50 });

  const data = await Promise.all(codes.data.map(async (promo) => {
    let coupon = couponOf(promo);
    if (typeof coupon === "string") coupon = await api.coupons.retrieve(coupon);

    return {
      id: promo.id,
      code: promo.code,
      active: promo.active,
      timesRedeemed: promo.times_redeemed,
      maxRedemptions: promo.max_redemptions ?? null,
      expiresAt: promo.expires_at ? new Date(promo.expires_at * 1000) : null,
      ...describe(coupon),
    };
  }));

  return res.status(200).send({ data });
});

// Crea un cupon y su codigo. `kind` = percent (1-100) o amount (importe en centavos, en la moneda de los planes).
exports.createCoupon = catchAsync(async (req, res, next) => {
  const { code, kind, value, duration, months, maxRedemptions, expiresAt } = req.body ?? {};

  if (!/^[A-Za-z0-9]{3,30}$/.test(String(code ?? ""))) return next(new AppError(`Code must be 3-30 letters or digits`, 406));
  if (!["percent", "amount"].includes(kind)) return next(new AppError(`Kind must be percent or amount`, 406));
  if (!["once", "repeating", "forever"].includes(duration)) return next(new AppError(`Invalid duration`, 406));

  const amount = Number(value);
  if (kind === "percent" ? !(amount > 0 && amount <= 100) : !(Number.isInteger(amount) && amount >= 50)) {
    return next(new AppError(kind === "percent" ? `Percent must be between 1 and 100` : `Amount must be whole cents (50 or more)`, 406));
  }

  if (duration === "repeating" && !(Number.isInteger(months) && months >= 1 && months <= 36)) {
    return next(new AppError(`Months must be between 1 and 36`, 406));
  }

  if (maxRedemptions != null && !(Number.isInteger(maxRedemptions) && maxRedemptions >= 1)) return next(new AppError(`Invalid max redemptions`, 406));

  const expires = expiresAt ? Math.floor(new Date(expiresAt).getTime() / 1000) : null;
  if (expires !== null && !(expires > Date.now() / 1000)) return next(new AppError(`Expiry must be in the future`, 406));

  const plan = await Billing.Plan.findOne({ order: [["sortOrder", "ASC"]] });
  const api = services.stripe.stripe();

  const coupon = await api.coupons.create({
    ...(kind === "percent" ? { percent_off: amount } : { amount_off: amount, currency: plan?.currency ?? "usd" }),
    duration,
    ...(duration === "repeating" ? { duration_in_months: months } : {}),
    metadata: { createdBy: String(req.sessionAccount.id) },
  });

  let promo;

  try {
    promo = await api.promotionCodes.create({
      promotion: { type: "coupon", coupon: coupon.id },
      code: String(code),
      ...(maxRedemptions ? { max_redemptions: maxRedemptions } : {}),
      ...(expires ? { expires_at: expires } : {}),
    });
  } catch (err) {
    // Sin codigo el cupon no sirve para nada: se retira para no dejar basura en Stripe.
    await api.coupons.del(coupon.id).catch(() => {});
    return next(new AppError(err.code === "resource_already_exists" ? `That code already exists` : err.message, 409));
  }

  services.logger.fromRequest(req, { action: LOG_ACTIONS.COUPON_CREATE, meta: { code: promo.code, kind, value: amount, duration } });

  return res.status(201).send({ id: promo.id, code: promo.code });
});

// Desactiva un codigo (no se puede borrar: Stripe lo conserva por las suscripciones que ya lo usaron).
exports.deactivateCoupon = catchAsync(async (req, res) => {
  const promo = await services.stripe.stripe().promotionCodes.update(req.params.id, { active: false });

  services.logger.fromRequest(req, { action: LOG_ACTIONS.COUPON_DEACTIVATE, meta: { code: promo.code } });

  return res.status(200).send({ id: promo.id, active: promo.active });
});

// ─── Estadisticas ─────────────────────────────────────────────────────────────

const MONTHS = 6;
const DAY = 86_400_000;

// Primer dia (UTC) de cada uno de los ultimos N meses, el actual incluido, como "YYYY-MM-01".
const lastMonths = (count) => {
  const now = new Date();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (count - 1 - i), 1));
    return d.toISOString().slice(0, 10);
  });
};

const monthKey = (date) => new Date(date).toISOString().slice(0, 7) + "-01";

const tally = (rows, pick) => {
  const out = {};
  for (const row of rows) out[pick(row)] = (out[pick(row)] ?? 0) + 1;
  return out;
};

// Resumen de la base de suscriptores: cuantos hay y de que tipo, ingreso recurrente, altas y bajas
// recientes y evolucion mensual. Se calcula sobre la tabla (una fila por cuenta), sin tocar Stripe.
exports.stats = catchAsync(async (_, res) => {
  const now = Date.now();
  const since = new Date(now - 30 * DAY);
  const months = lastMonths(MONTHS);
  const from = new Date(`${months[0]}T00:00:00Z`);

  const [rows, accounts, mrr] = await Promise.all([
    Billing.Subscription.findAll({ include: [{ model: Billing.Plan, as: "plan" }] }),
    Accounts.Account.count(),
    recurring(),
  ]);

  const live = rows.filter((row) => services.entitlements.grants(row));
  const paying = live.filter((row) => row.source === "stripe");

  const created = rows.filter((row) => new Date(row.createdAt) >= from);
  const ended = rows.filter((row) => row.canceledAt && new Date(row.canceledAt) >= from);

  const newMonth = tally(created, (row) => monthKey(row.createdAt));
  const endedMonth = tally(ended, (row) => monthKey(row.canceledAt));

  const new30 = rows.filter((row) => new Date(row.createdAt) >= since).length;
  const lost30 = rows.filter((row) => row.canceledAt && new Date(row.canceledAt) >= since).length;

  return res.status(200).send({
    live: live.length,
    paying: paying.length,
    manual: live.length - paying.length,
    conversion: accounts ? Number(((live.length / accounts) * 100).toFixed(2)) : 0,
    mrr,
    arr: Object.fromEntries(Object.entries(mrr).map(([currency, cents]) => [currency, cents * 12])),
    new30,
    lost30,
    // Bajas de los ultimos 30 dias sobre quienes habia al empezar (los de ahora mas los que se fueron).
    churn: live.length + lost30 ? Number(((lost30 / (live.length + lost30)) * 100).toFixed(1)) : 0,
    pastDue: rows.filter((row) => row.status === "past_due").length,
    ending: live.filter((row) => row.cancelAtPeriodEnd).length,
    renewing7: paying.filter((row) => !row.cancelAtPeriodEnd && new Date(row.currentPeriodEnd).getTime() - now <= 7 * DAY).length,
    byPlan: tally(live, (row) => row.plan?.name ?? "—"),
    byInterval: tally(live, (row) => row.interval),
    series: months.map((day) => ({ day, created: newMonth[day] ?? 0, ended: endedMonth[day] ?? 0 })),
  });
});
