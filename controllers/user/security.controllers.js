const { Op } = require("sequelize");
const Accounts = require("../../models/accounts.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const AppError = require("../../utils/appError");
const LOG_ACTIONS = require("../../utils/log.actions");
const twoFactor = require("../../utils/twoFactor");
const { compare } = require("../../utils/hash.util");
const { checkSecondFactor } = require("../auth/accounts.controllers");

// ─── Sesiones ─────────────────────────────────────────────────────────────────

// Una sesion = una familia de tokens de refresco (cada renovacion añade una fila). De cada familia
// se toma la fila mas reciente: da la ultima actividad, el navegador y la ubicacion actuales.
const sessionDto = (row, current) => ({
  id: row.family,
  browser: row.browser,
  os: row.os,
  deviceType: row.deviceType ?? "desktop",
  ip: row.ip,
  location: row.location,
  startedAt: row.startedAt ?? row.createdAt,
  lastSeenAt: row.createdAt,
  current: row.family === current,
});

exports.sessions = catchAsync(async (req, res) => {
  const rows = await Accounts.Session.findAll({
    where: { accountId: req.sessionAccount.id, expiresAt: { [Op.gt]: new Date() } },
    order: [["createdAt", "DESC"]],
  });

  const seen = new Set();
  const list = [];

  for (const row of rows) {
    if (seen.has(row.family)) continue;
    seen.add(row.family);
    list.push(sessionDto(row, req.sessionFamily));
  }

  // La sesion desde la que se mira, primero.
  list.sort((a, b) => Number(b.current) - Number(a.current));

  return res.status(200).send(list);
});

exports.revokeSession = catchAsync(async (req, res, next) => {
  const where = { accountId: req.sessionAccount.id, family: req.params.id };

  if (!(await Accounts.Session.count({ where }))) return next(new AppError(`Session not found`, 404));

  await Accounts.Session.destroy({ where });

  services.logger.fromRequest(req, { action: LOG_ACTIONS.SESSION_REVOKE });

  // Si cerro la sesion desde la que navega, tambien se limpian sus cookies.
  const self = req.params.id === req.sessionFamily;
  if (self) await services.auth.revoke(res, null);

  return res.status(200).send({ message: "Session closed", self });
});

exports.revokeOthers = catchAsync(async (req, res) => {
  const where = { accountId: req.sessionAccount.id };
  if (req.sessionFamily) where.family = { [Op.ne]: req.sessionFamily };

  const rows = await Accounts.Session.findAll({ where, attributes: ["family"] });
  await Accounts.Session.destroy({ where });

  services.logger.fromRequest(req, { action: LOG_ACTIONS.SESSION_REVOKE });

  return res.status(200).send({ message: "Sessions closed", closed: new Set(rows.map((row) => row.family)).size });
});

// ─── Dispositivos de confianza ────────────────────────────────────────────────

const deviceDto = (device, current) => ({
  id: device.id,
  browser: device.browser,
  os: device.os,
  deviceType: device.deviceType ?? "desktop",
  ip: device.ip,
  location: device.location,
  lastUsedAt: device.lastUsedAt,
  expiresAt: device.expiresAt,
  current: device.id === current,
});

exports.trustedDevices = catchAsync(async (req, res) => {
  const accountId = req.sessionAccount.id;

  const [devices, current] = await Promise.all([
    Accounts.TrustedDevice.findAll({ where: { accountId, expiresAt: { [Op.gt]: new Date() } }, order: [["lastUsedAt", "DESC"]] }),
    services.trust.find(req, accountId),
  ]);

  return res.status(200).send(devices.map((device) => deviceDto(device, current?.id)));
});

// Marca el navegador actual como de confianza (solo tiene sentido con el doble factor activo).
exports.trustDevice = catchAsync(async (req, res, next) => {
  const account = await Accounts.Account.findByPk(req.sessionAccount.id, { attributes: ["id", "twoFactorEnabled"] });

  if (!account.twoFactorEnabled) return next(new AppError(`Enable two-factor authentication first`, 400));

  await services.trust.trust(req, res, account.id);

  return res.status(201).send({ message: "Device trusted" });
});

exports.forgetDevice = catchAsync(async (req, res, next) => {
  const accountId = req.sessionAccount.id;
  const device = await Accounts.TrustedDevice.findOne({ where: { id: req.params.id, accountId } });

  if (!device) return next(new AppError(`Device not found`, 404));

  const current = await services.trust.find(req, accountId);
  await device.destroy();
  if (current?.id === device.id) services.trust.forget(res, accountId);

  return res.status(200).send({ message: "Device removed" });
});

// ─── Doble factor (TOTP) ──────────────────────────────────────────────────────

const unscoped = (id) => Accounts.Account.unscoped().findByPk(id);

// Paso 1 del alta: crea un secreto pendiente y lo devuelve junto a la URL otpauth (el front dibuja
// el QR). No activa nada todavia.
exports.twoFactorSetup = catchAsync(async (req, res, next) => {
  const account = await unscoped(req.sessionAccount.id);

  if (account.twoFactorEnabled) return next(new AppError(`Two-factor authentication is already enabled`, 400));

  // La cuenta de demostracion es publica (su clave se muestra en el login): con un segundo factor
  // propio cualquiera podria dejar a los demas fuera.
  if (await services.demo.isDemo(account.id)) return next(new AppError(`The demo account cannot use two-factor authentication`, 403));

  const secret = twoFactor.generateSecret();
  await account.update({ twoFactorSecret: twoFactor.encryptSecret(secret) });

  return res.status(200).send({ secret, url: twoFactor.otpauthUrl(account.email, secret) });
});

// Paso 2: confirma con un codigo de la app, activa y entrega los codigos de respaldo (una sola vez).
exports.twoFactorEnable = catchAsync(async (req, res, next) => {
  const account = await unscoped(req.sessionAccount.id);

  if (account.twoFactorEnabled) return next(new AppError(`Two-factor authentication is already enabled`, 400));

  if (!account.twoFactorSecret || !twoFactor.verifyTotp(twoFactor.decryptSecret(account.twoFactorSecret), req.body?.code)) {
    return next(new AppError(`Incorrect code`, 401));
  }

  const { codes, hashes } = twoFactor.generateBackupCodes();
  await account.update({ twoFactorEnabled: true, twoFactorBackupCodes: hashes });

  services.logger.fromRequest(req, { action: LOG_ACTIONS.ACCOUNT_2FA_ENABLE });

  return res.status(200).send({ backupCodes: codes });
});

// Desactivar pide la contrasena y un codigo vigente (de la app o de respaldo).
exports.twoFactorDisable = catchAsync(async (req, res, next) => {
  const account = await unscoped(req.sessionAccount.id);
  const { password, code } = req.body ?? {};

  if (!account.twoFactorEnabled) return next(new AppError(`Two-factor authentication is not enabled`, 400));

  if (!password || !(await compare(password, account.password))) return next(new AppError(`Incorrect password`, 401));
  if (!(await checkSecondFactor(account, code))) return next(new AppError(`Incorrect code`, 401));

  await account.update({ twoFactorEnabled: false, twoFactorSecret: null, twoFactorBackupCodes: null });
  await Accounts.TrustedDevice.destroy({ where: { accountId: account.id } });
  services.trust.forget(res, account.id);

  services.logger.fromRequest(req, { action: LOG_ACTIONS.ACCOUNT_2FA_DISABLE });

  return res.status(200).send({ message: "Two-factor authentication disabled" });
});
