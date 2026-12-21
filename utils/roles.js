// Niveles de autoridad (ver seeders/data/role.data.seeders.js). Un nivel incluye a los de abajo.
const ROLES = {
  USER: 10000,
  PREMIUM: 20000,
  // Premium con acceso tambien a la biblioteca +18 (sin anuncios, como Premium).
  ADULT: 25000,
  MODERATOR: 30000,
  ADMIN: 40000,
};

// La biblioteca +18 es un sitio aparte: solo la ve quien tiene el nivel ADULT o mayor.
const canViewAdult = (account) => Number(account?.authority) >= ROLES.ADULT;

module.exports = { ...ROLES, canViewAdult };
