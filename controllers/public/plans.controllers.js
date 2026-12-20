const Billing = require("../../models/billing.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");

// Los planes que se pueden contratar (con precio configurado) y lo que da cada uno.
exports.plans = catchAsync(async (_, res) => {
  const plans = await Billing.Plan.findAll({ where: { active: true }, order: [["sortOrder", "ASC"]] });

  const data = plans
    .filter((plan) => plan.monthlyAmount !== null || plan.yearlyAmount !== null)
    .map((plan) => ({
      code: plan.code,
      name: plan.name,
      currency: plan.currency,
      monthlyAmount: plan.monthlyAmount,
      yearlyAmount: plan.yearlyAmount,
      entitlements: services.entitlements.forAuthority(plan.authority),
    }));

  return res.status(200).send({ data, free: services.entitlements.forAuthority(0) });
});
