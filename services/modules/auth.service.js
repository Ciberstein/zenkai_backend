const { generateJWT, generateRefreshJWT } = require("../../utils/jwt");
const crypto = require("crypto");
const { Op } = require("sequelize");
const Accounts = require("../../models/accounts.models");
const { describe } = require("../../utils/device.util");

const ACCESS_COOKIE = "zk_access";
const REFRESH_COOKIE = "zk_refresh";
// Perfil elegido en este navegador (ver profiles.service).
const PROFILE_COOKIE = "zk_profile";

// SameSite=None is required because the SPA and the API sit on different
// subdomains in production; Secure is mandatory whenever None is used, so it
// is only relaxed in development where the browser allows plain http.
const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  path: "/",
});

const parseDuration = (value, fallback) => {
  const match = /^(\d+)([smhd])$/.exec(String(value ?? ""));
  if (!match) return fallback;

  const units = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return Number(match[1]) * units[match[2]];
};

// Issues both tokens, persists the refresh session and writes the cookies.
// Used by login, register and refresh so the three stay in sync.
//
// `meta.family` / `meta.startedAt` solo los pasa la renovacion: la sesion sigue siendo la misma
// aunque el token de refresco rote. Un inicio de sesion nuevo abre una familia nueva. El token de
// acceso lleva la familia (`sid`) para que cerrar la sesion lo invalide al instante.
const issue = async (res, account, meta = {}) => {
  const family = meta.family ?? crypto.randomUUID();
  const startedAt = meta.startedAt ?? new Date();

  const access = await generateJWT(account.id, undefined, { sid: family });
  const refresh = await generateRefreshJWT(account.id);

  const maxAge = parseDuration(process.env.JWT_REFRESH_EXPIRE_IN, 30 * 86_400_000);
  const device = describe({ agent: meta.agent, ip: meta.ip });

  await Accounts.Session.create({
    accountId: account.id,
    token: refresh,
    ip: device.ip,
    agent: meta.agent ?? null,
    browser: device.browser,
    os: device.os,
    deviceType: device.deviceType,
    location: device.location,
    family,
    startedAt,
    expiresAt: new Date(Date.now() + maxAge),
  });

  res.cookie(ACCESS_COOKIE, access, {
    ...cookieOptions(),
    maxAge: parseDuration(process.env.JWT_EXPIRE_IN, 900_000),
  });
  res.cookie(REFRESH_COOKIE, refresh, { ...cookieOptions(), maxAge });

  return { access, refresh, family };
};

// Cierra la sesion de ese token de refresco entera (todas las filas de su familia).
const revoke = async (res, refresh) => {
  if (refresh) {
    const session = await Accounts.Session.findOne({ where: { token: refresh }, attributes: ["accountId", "family"] });

    if (session) await Accounts.Session.destroy({ where: { accountId: session.accountId, family: session.family } });
    else await Accounts.Session.destroy({ where: { token: refresh } });
  }

  res.clearCookie(ACCESS_COOKIE, cookieOptions());
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.clearCookie(PROFILE_COOKIE, cookieOptions());
};

// ¿Sigue viva la sesion a la que pertenece un token de acceso? Los tokens sin `sid` (emitidos antes
// de existir las sesiones) valen hasta caducar.
const alive = async (accountId, sid) => {
  if (!sid) return true;

  const live = await Accounts.Session.findOne({
    where: { accountId, family: sid, expiresAt: { [Op.gt]: new Date() } },
    attributes: ["id"],
  });

  return Boolean(live);
};

module.exports = { ACCESS_COOKIE, REFRESH_COOKIE, PROFILE_COOKIE, cookieOptions, issue, revoke, alive };
