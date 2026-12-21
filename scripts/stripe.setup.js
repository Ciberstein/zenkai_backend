require("dotenv").config();

// Crea en Stripe los productos y precios de los planes y guarda sus IDs en `billing.plans`.
// Es idempotente: cada precio lleva una `lookup_key` fija (zenkai_<plan>_<month|year>), asi que
// volver a lanzarlo reutiliza lo que ya existe y no duplica nada.
//
//   npm run stripe:setup -- --currency usd --premium-month 4.99 --premium-year 49.99 \
//                           --premium_plus-month 7.99 --premium_plus-year 79.99
//
// Sin `--apply` solo enseña lo que haria (no llama a Stripe ni a la base).
//   --apply   crea productos y precios en Stripe
//   --save    ademas, guarda importes e IDs en la tabla de planes (requiere --apply)
//   --live    permite una clave sk_live_ (por defecto solo se aceptan claves de prueba)
// Los importes se dan en unidades normales (4.99) y se envian en centavos.
// Un precio cuyo importe ya esta en Stripe con otro valor no se modifica (Stripe no deja):
// se crea uno nuevo y la lookup_key se transfiere a el.

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const value = (name) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
};

const PLANS = [
  { code: "premium", name: "ZENKAI Premium", description: "Sin anuncios, mejora con IA y máxima resolución." },
  { code: "premium_plus", name: "ZENKAI Premium +18", description: "Todo Premium y acceso al contenido +18." },
];

const currency = String(value("currency") ?? "usd").toLowerCase();

// Importe en centavos o null si no se indico ese precio.
const amount = (code, interval) => {
  const raw = value(`${code}-${interval}`);
  if (raw === undefined) return null;

  const cents = Math.round(Number(raw) * 100);
  if (!Number.isInteger(cents) || cents <= 0) throw new Error(`Importe no valido para ${code}-${interval}: ${raw}`);

  return cents;
};

const key = process.env.STRIPE_SECRET_KEY;

const run = async () => {
  const wanted = PLANS.flatMap((plan) =>
    ["month", "year"].map((interval) => ({ plan, interval, cents: amount(plan.code, interval) }))
  ).filter((item) => item.cents !== null);

  if (!wanted.length) throw new Error("No se indico ningun precio (ver cabecera del script)");

  console.log(`Moneda: ${currency.toUpperCase()}`);
  for (const { plan, interval, cents } of wanted) {
    console.log(`  ${plan.code} / ${interval}: ${(cents / 100).toFixed(2)}  (lookup_key zenkai_${plan.code}_${interval})`);
  }

  if (!flag("apply")) return console.log("\nSimulacion: no se ha tocado nada. Añade --apply para crearlo en Stripe.");

  if (!key) throw new Error("Falta STRIPE_SECRET_KEY en el .env");
  if (key.startsWith("sk_live_") && !flag("live")) throw new Error("Es una clave de produccion; usa --live si es lo que quieres");

  const stripe = require("stripe")(key);
  const result = {};

  for (const { plan, interval, cents } of wanted) {
    const lookup = `zenkai_${plan.code}_${interval}`;
    const [existing] = (await stripe.prices.list({ lookup_keys: [lookup], active: true, limit: 1 })).data;

    // Mismo importe, moneda y periodo: se reutiliza tal cual.
    if (existing && existing.unit_amount === cents && existing.currency === currency && existing.recurring?.interval === interval) {
      console.log(`= ${lookup}: ya existe (${existing.id})`);
      result[`${plan.code}:${interval}`] = { id: existing.id, cents };
      continue;
    }

    // El producto es el mismo entre mensual y anual: se reutiliza el del precio existente o se crea.
    const sibling = (await stripe.prices.list({ lookup_keys: [`zenkai_${plan.code}_${interval === "month" ? "year" : "month"}`], limit: 1 })).data[0];
    const product = existing?.product ?? sibling?.product ?? (await stripe.products.create({
      name: plan.name,
      description: plan.description,
      metadata: { plan: plan.code },
    })).id;

    const price = await stripe.prices.create({
      product,
      currency,
      unit_amount: cents,
      recurring: { interval },
      lookup_key: lookup,
      transfer_lookup_key: true,
      metadata: { plan: plan.code, interval },
    });

    console.log(`+ ${lookup}: creado (${price.id})`);
    result[`${plan.code}:${interval}`] = { id: price.id, cents };
  }

  if (!flag("save")) return console.log("\nEn Stripe esta listo. Añade --save para guardar los IDs en la base de datos.");

  const { db } = require("../database/config");
  const init = require("../models/init.models");
  const { Plan } = require("../models/billing.models");

  await db.authenticate();
  init();

  // Igual que el arranque del servidor: si la base aun no tiene el esquema de facturacion o los
  // planes (backend sin desplegar con este codigo), se crean aqui.
  await require("../database/schemas").createSchemas();
  await require("../database/migrations").ensureColumns();
  await db.sync({ force: false });
  await require("../seeders/plan.seeders").plan_seeder();

  for (const plan of PLANS) {
    const month = result[`${plan.code}:month`];
    const year = result[`${plan.code}:year`];
    if (!month && !year) continue;

    const values = { currency };
    if (month) Object.assign(values, { monthlyAmount: month.cents, stripeMonthlyPriceId: month.id });
    if (year) Object.assign(values, { yearlyAmount: year.cents, stripeYearlyPriceId: year.id });

    const [updated] = await Plan.update(values, { where: { code: plan.code } });
    console.log(`${updated ? "Guardado" : "No existe el plan"} ${plan.code} en la base de datos`);
  }

  await db.close();
};

run().then(() => process.exit(0)).catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
