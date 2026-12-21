const { DataTypes } = require("sequelize");
const { db } = require("../database/config");

// Un nivel de suscripcion (Premium, Premium +18). `authority` es el rol que concede mientras la
// suscripcion este vigente: asi los permisos siguen colgando de utils/roles y no hay un segundo
// sistema de permisos. Los importes van en la unidad menor de la moneda (centavos).
const Plan = db.define(
  "billing_plans",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false, field: "id" },
    code: { type: DataTypes.STRING(32), allowNull: false, unique: true, field: "code" },
    name: { type: DataTypes.STRING(64), allowNull: false, field: "name" },
    authority: { type: DataTypes.INTEGER, allowNull: false, field: "authority" },
    currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: "usd", field: "currency" },
    monthlyAmount: { type: DataTypes.INTEGER, allowNull: true, field: "monthlyAmount" },
    yearlyAmount: { type: DataTypes.INTEGER, allowNull: true, field: "yearlyAmount" },
    // Ids de los precios en Stripe (price_...). Sin ellos el plan no se puede contratar.
    stripeMonthlyPriceId: { type: DataTypes.STRING, allowNull: true, field: "stripeMonthlyPriceId" },
    stripeYearlyPriceId: { type: DataTypes.STRING, allowNull: true, field: "stripeYearlyPriceId" },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: "active" },
    sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "sortOrder" },
  },
  { tableName: "billing_plans", schema: "billing" }
);

// La suscripcion de una cuenta: una sola fila por cuenta (se actualiza al cambiar de plan o renovar).
// `source` distingue las que cobra Stripe de las que concede un administrador a mano (sin renovacion).
const Subscription = db.define(
  "billing_subscriptions",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false, field: "id" },
    accountId: { type: DataTypes.INTEGER, allowNull: false, unique: true, field: "accountId" },
    planId: { type: DataTypes.INTEGER, allowNull: false, field: "planId" },
    interval: { type: DataTypes.ENUM("month", "year"), allowNull: false, defaultValue: "month", field: "interval" },
    status: {
      type: DataTypes.ENUM("trialing", "active", "past_due", "canceled", "expired"),
      allowNull: false,
      defaultValue: "active",
      field: "status",
    },
    source: { type: DataTypes.ENUM("stripe", "manual"), allowNull: false, defaultValue: "manual", field: "source" },
    currentPeriodStart: { type: DataTypes.DATE, allowNull: true, field: "currentPeriodStart" },
    currentPeriodEnd: { type: DataTypes.DATE, allowNull: false, field: "currentPeriodEnd" },
    cancelAtPeriodEnd: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: "cancelAtPeriodEnd" },
    canceledAt: { type: DataTypes.DATE, allowNull: true, field: "canceledAt" },
    stripeCustomerId: { type: DataTypes.STRING, allowNull: true, field: "stripeCustomerId" },
    stripeSubscriptionId: { type: DataTypes.STRING, allowNull: true, unique: true, field: "stripeSubscriptionId" },
  },
  { tableName: "billing_subscriptions", schema: "billing" }
);

// Eventos de Stripe ya procesados. Stripe reintenta y puede repetir un evento: el id unico
// (evt_...) hace que el segundo intento no vuelva a aplicarse.
const WebhookEvent = db.define(
  "billing_webhook_events",
  {
    id: { type: DataTypes.STRING, primaryKey: true, allowNull: false, field: "id" },
    type: { type: DataTypes.STRING(80), allowNull: false, field: "type" },
  },
  { tableName: "billing_webhook_events", schema: "billing" }
);

module.exports = { Plan, Subscription, WebhookEvent };
