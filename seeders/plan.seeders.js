const { plans } = require("./data/plan.data.seeders");
const Billing = require("../models/billing.models");

const plan_seeder = async () => {
  try {
    // Solo se crean los que faltan: no se pisan los precios que ya se hayan configurado.
    const existing = new Set((await Billing.Plan.findAll({ attributes: ["code"] })).map((plan) => plan.code));
    const missing = plans.filter((plan) => !existing.has(plan.code));

    if (missing.length) {
      await Billing.Plan.bulkCreate(missing);
      return 'SYNC';
    }
    return 'EXISTING';
  } catch { return 'ERROR'; }
};

module.exports = { plan_seeder };
