const ROLES = require("../../utils/roles");

// Los importes y los precios de Stripe se rellenan despues (panel o sincronizacion): aqui solo
// existe el nivel. Sin importe, el plan no se ofrece a la venta.
const plans = [
  { code: "premium",      name: "Premium",     authority: ROLES.PREMIUM, sortOrder: 1 },
  { code: "premium_plus", name: "Premium +18", authority: ROLES.ADULT,   sortOrder: 2 },
];

module.exports = { plans };
