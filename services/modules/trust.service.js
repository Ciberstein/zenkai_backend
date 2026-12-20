const crypto = require("crypto");
const { Op } = require("sequelize");
const Accounts = require("../../models/accounts.models");
const auth = require("./auth.service");
const { describe } = require("../../utils/device.util");

const DAY = 86_400_000;
const TRUST_MS = (Number(process.env.TRUSTED_DEVICE_DAYS) || 30) * DAY;

// Una cookie por cuenta: en un navegador compartido cada cuenta confia por separado.
const cookieName = (accountId) => `zk_trusted_${accountId}`;
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");

const find = (req, accountId) => {
  const raw = req.cookies?.[cookieName(accountId)];
  if (!raw) return null;

  return Accounts.TrustedDevice.findOne({
    where: { accountId, tokenHash: hash(raw), expiresAt: { [Op.gt]: new Date() } },
  });
};

// ¿Este navegador ya paso el segundo factor y se marco como de confianza?
const isTrusted = async (req, accountId) => {
  const device = await find(req, accountId);
  if (!device) return false;

  await device.update({ lastUsedAt: new Date(), ip: describe({ agent: req.headers["user-agent"], ip: req.ip }).ip });
  return true;
};

const trust = async (req, res, accountId) => {
  // Si este navegador ya estaba registrado se reemplaza, no se duplica.
  const previous = await find(req, accountId);
  if (previous) await previous.destroy();

  const raw = crypto.randomBytes(32).toString("hex");
  const info = describe({ agent: req.headers["user-agent"], ip: req.ip });

  await Accounts.TrustedDevice.create({
    accountId,
    tokenHash: hash(raw),
    browser: info.browser,
    os: info.os,
    deviceType: info.deviceType,
    ip: info.ip,
    location: info.location,
    lastUsedAt: new Date(),
    expiresAt: new Date(Date.now() + TRUST_MS),
  });

  res.cookie(cookieName(accountId), raw, { ...auth.cookieOptions(), maxAge: TRUST_MS });
};

const forget = (res, accountId) => res.clearCookie(cookieName(accountId), auth.cookieOptions());

module.exports = { find, isTrusted, trust, forget };
