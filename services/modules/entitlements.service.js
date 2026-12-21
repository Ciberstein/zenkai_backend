const ROLES = require("../../utils/roles");

// Lo que cada nivel puede hacer. Es la unica fuente: ni el panel ni el reproductor preguntan
// "¿es premium?", preguntan por la capacidad concreta (`ai`, `adult`, `maxHeight`, `ads`).
//
// Los permisos salen del rol EFECTIVO de la cuenta, asi que quien tiene Premium porque un
// administrador se lo puso a mano sigue teniendolo igual que quien lo paga, y el staff lo tiene todo.
const FREE_MAX_HEIGHT = 720;

// Dias que se mantiene el acceso tras un cobro fallido, mientras Stripe reintenta.
const GRACE_DAYS = 3;

// Perfiles que puede tener una cuenta.
const PROFILES = { free: 1, premium: 3, premium_plus: 5 };

// Capitulos de manga nuevos que puede abrir al dia el plan gratuito (null = sin limite).
const FREE_CHAPTERS_PER_DAY = 5;

const forAuthority = (authority) => {
  const level = Number(authority) || 0;
  const premium = level >= ROLES.PREMIUM;
  const tier = level >= ROLES.ADULT ? "premium_plus" : premium ? "premium" : "free";

  return {
    tier,
    profiles: PROFILES[tier],                       // perfiles por cuenta
    chaptersPerDay: premium ? null : FREE_CHAPTERS_PER_DAY, // manga: capitulos nuevos al dia
    early: level >= ROLES.ADULT,                    // manga: acceso adelantado a capitulos nuevos
    maxHeight: premium ? null : FREE_MAX_HEIGHT,   // null = sin tope
    ai: premium,                                    // mejora de imagen con IA en el reproductor
    adult: level >= ROLES.ADULT,                    // biblioteca +18
    ads: !premium,                                  // la version gratuita muestra publicidad
  };
};

// ¿Da acceso esta suscripcion ahora mismo? Vigente hasta el fin del periodo pagado; si el cobro
// fallo (`past_due`) se añaden unos dias de gracia. Cancelar mantiene el acceso hasta el final.
const grants = (subscription, now = new Date()) => {
  if (!subscription || !subscription.plan) return false;
  if (!["active", "trialing", "past_due", "canceled"].includes(subscription.status)) return false;

  const end = new Date(subscription.currentPeriodEnd).getTime();
  const grace = subscription.status === "past_due" ? GRACE_DAYS * 86_400_000 : 0;

  return end + grace > now.getTime();
};

// Rol efectivo: el mayor entre el de la cuenta (staff, o Premium dado a mano) y el del plan vigente.
const effectiveAuthority = (account, subscription) =>
  Math.max(Number(account.authority) || 0, grants(subscription) ? subscription.plan.authority : 0);

// Resumen publico de la suscripcion para el frontend.
const summary = (subscription) =>
  subscription
    ? {
      plan: subscription.plan?.code ?? null,
      planName: subscription.plan?.name ?? null,
      interval: subscription.interval,
      status: subscription.status,
      source: subscription.source,
      currentPeriodEnd: subscription.currentPeriodEnd,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      active: grants(subscription),
    }
    : null;

module.exports = { FREE_CHAPTERS_PER_DAY, FREE_MAX_HEIGHT, GRACE_DAYS, forAuthority, grants, effectiveAuthority, summary };
