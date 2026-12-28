const AppError = require("../../utils/appError");
const catchAsync = require("../../utils/catchAsync");
const services = require("../../services");
const LOG_ACTIONS = require("../../utils/log.actions");
const reads = require("../../services/uploader/reads");
const writes = require("../../services/uploader/writes");

// Credenciales que usa la aplicacion de escritorio (zenkai_uploader) para publicar: solo R2, donde sube los videos
// y las paginas directamente. La base nunca sale del backend: el uploader lee y escribe por estas rutas.
// R2 usa por defecto el mismo token del backend (R2_*); con UPLOADER_R2_* se le da uno propio (por ejemplo,
// "Object Read & Write" solo sobre el bucket). El uploader las guarda en memoria.

const read = () => {
  const env = process.env;

  const r2 = {
    account: env.UPLOADER_R2_ACCOUNT_ID || env.R2_ACCOUNT_ID || "",
    key: env.UPLOADER_R2_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID || "",
    secret: env.UPLOADER_R2_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY || "",
    bucket: env.UPLOADER_R2_BUCKET || env.R2_BUCKET || "",
    publicUrl: env.UPLOADER_R2_PUBLIC_URL || env.R2_PUBLIC_URL || "",
    endpoint: env.UPLOADER_R2_ENDPOINT || env.R2_ENDPOINT || "",
  };

  const missing = [
    !r2.key && "R2_ACCESS_KEY_ID",
    !r2.secret && "R2_SECRET_ACCESS_KEY",
    !r2.bucket && "R2_BUCKET",
    !r2.account && !r2.endpoint && "R2_ACCOUNT_ID",
  ].filter(Boolean);

  return { r2, missing };
};

exports.credentials = catchAsync(async (req, res, next) => {
  const { r2, missing } = read();

  if (missing.length) {
    return next(new AppError(`Uploader credentials are not configured on the server (missing: ${missing.join(", ")})`, 503));
  }

  // Queda registro de quien pidio las credenciales (y desde donde), como un login.
  services.logger.write({ actorId: req.sessionAccount.id, action: LOG_ACTIONS.UPLOADER_CREDENTIALS, ip: req.ip });

  res.set("Cache-Control", "no-store");

  return res.status(200).send({
    account: { id: req.sessionAccount.id, username: req.sessionAccount.username, authority: req.sessionAccount.authority },
    r2,
  });
});

// ─── Lecturas ─────────────────────────────────────────────────────────────────
// Lo que el uploader consultaba directo en la base. Cada ruta es una operacion concreta con sus parametros
// validados: nunca se ejecuta SQL que mande el cliente. Responden { data } con la misma forma que antes.

const respond = (fn) => catchAsync(async (req, res, next) => {
  const data = await fn(req, next);
  if (data === undefined) return undefined;   // ya respondio con un error
  res.set("Cache-Control", "no-store");
  return res.status(200).send({ data });
});

const malIdOf = (req, next) => {
  const value = Number(req.params.malId);
  if (Number.isInteger(value) && value > 0) return value;
  next(new AppError("Invalid malId", 400));
  return null;
};

const ids = (text) => String(text ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 200);
const listParams = ({ q, status, order, page, size }) => ({ q: String(q ?? ""), status, order, page, size });

const withMalId = (fn) => respond((req, next) => {
  const malId = malIdOf(req, next);
  return malId === null ? undefined : fn(malId, req);
});

exports.ping = respond(() => reads.test());
exports.searchAnime = respond((req) => reads.searchAnime(req.query.q ?? ""));
exports.catalog = respond((req) => reads.catalog(listParams(req.query)));
exports.animeEpisodes = withMalId((malId) => reads.episodesOf(malId));
exports.animeDetail = withMalId((malId) => reads.animeDetail(malId));
exports.hlsSources = withMalId((malId) => reads.hlsSources(malId));

exports.playback = withMalId(async (malId, req) => {
  const number = Number(req.params.number);
  if (!Number.isFinite(number)) throw new AppError("Invalid episode number", 400);
  try {
    return await reads.playback({ malId, number });
  } catch (err) {
    if (/ya no existe/.test(err.message)) throw new AppError("El episodio ya no existe", 404);
    throw err;
  }
});

exports.activity = respond((req) => reads.activity(req.query.days));
exports.catalogStats = respond(() => reads.catalogStats());
exports.pending = respond(() => reads.pending());
exports.pendingFinished = respond(() => reads.pendingFinished());
exports.titles = respond((req) => reads.titlesOf({ anime: ids(req.query.anime), manga: ids(req.query.manga) }));

exports.searchManga = respond((req) => reads.searchManga(req.query.q ?? ""));
exports.pendingManga = respond(() => reads.pendingManga());
exports.catalogManga = respond((req) => reads.catalogManga(listParams(req.query)));
exports.mangaDetail = withMalId((malId) => reads.detailOf(malId));
exports.mangaChapters = withMalId((malId) => reads.chaptersOf(malId));

exports.mangaPages = withMalId((malId, req) => {
  const number = Number(req.params.number);
  if (!Number.isFinite(number)) throw new AppError("Invalid chapter number", 400);
  return reads.readPages({ malId, number, language: req.query.language });
});

// ─── Escrituras ───────────────────────────────────────────────────────────────
// POST /ops/:name con los datos de la operacion en el cuerpo. Solo existen las de la lista (writes.OPS): cada una
// valida sus datos y ejecuta sus propias consultas. Las que cambian la base quedan en el registro de acciones.

const TRACKED = ["malId", "number", "episodeId", "id", "language", "type"];

exports.op = catchAsync(async (req, res, next) => {
  const { name } = req.params;
  const entry = Object.hasOwn(writes.OPS, name) ? writes.OPS[name] : null;
  if (!entry) return next(new AppError("Unknown uploader operation", 404));

  const args = req.body;
  if (!args || typeof args !== "object" || Array.isArray(args)) return next(new AppError("The body must be a JSON object", 400));

  const data = await entry.run(args);

  if (entry.write) {
    const meta = { op: name };
    for (const key of TRACKED) if (args[key] !== undefined && typeof args[key] !== "object") meta[key] = args[key];
    services.logger.write({ actorId: req.sessionAccount.id, action: LOG_ACTIONS.UPLOADER_OP, meta, ip: req.ip });
  }

  res.set("Cache-Control", "no-store");
  return res.status(200).send({ data: data ?? null });
});
