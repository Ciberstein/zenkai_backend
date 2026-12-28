const AppError = require("../../utils/appError");
const catchAsync = require("../../utils/catchAsync");
const services = require("../../services");
const LOG_ACTIONS = require("../../utils/log.actions");
const parseDatabaseUrl = require("../../utils/databaseUrl");

// Credenciales que usa la aplicacion de escritorio (zenkai_uploader) para publicar: la conexion a la base y un
// token de R2 limitado al bucket. Salen de variables de entorno propias (UPLOADER_*), distintas de las que usa el
// backend, para que el uploader trabaje con permisos acotados: un usuario de Postgres solo con los esquemas del
// catalogo. R2 usa por defecto el mismo token del backend (R2_*); con UPLOADER_R2_* se le da uno propio (por
// ejemplo, "Object Read & Write" solo sobre el bucket). El uploader las guarda en memoria.

const read = () => {
  const env = process.env;
  const db = parseDatabaseUrl(env.UPLOADER_DATABASE_URL ?? "");

  const r2 = {
    account: env.UPLOADER_R2_ACCOUNT_ID || env.R2_ACCOUNT_ID || "",
    key: env.UPLOADER_R2_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID || "",
    secret: env.UPLOADER_R2_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY || "",
    bucket: env.UPLOADER_R2_BUCKET || env.R2_BUCKET || "",
    publicUrl: env.UPLOADER_R2_PUBLIC_URL || env.R2_PUBLIC_URL || "",
    endpoint: env.UPLOADER_R2_ENDPOINT || env.R2_ENDPOINT || "",
  };

  const missing = [
    !db && "UPLOADER_DATABASE_URL",
    !r2.key && "R2_ACCESS_KEY_ID",
    !r2.secret && "R2_SECRET_ACCESS_KEY",
    !r2.bucket && "R2_BUCKET",
    !r2.account && !r2.endpoint && "R2_ACCOUNT_ID",
  ].filter(Boolean);

  return { db, r2, missing };
};

exports.credentials = catchAsync(async (req, res, next) => {
  const { db, r2, missing } = read();

  if (missing.length) {
    return next(new AppError(`Uploader credentials are not configured on the server (missing: ${missing.join(", ")})`, 503));
  }

  // Queda registro de quien pidio las credenciales (y desde donde), como un login.
  services.logger.write({ actorId: req.sessionAccount.id, action: LOG_ACTIONS.UPLOADER_CREDENTIALS, ip: req.ip });

  res.set("Cache-Control", "no-store");

  return res.status(200).send({
    account: { id: req.sessionAccount.id, username: req.sessionAccount.username, authority: req.sessionAccount.authority },
    db,
    r2,
  });
});
