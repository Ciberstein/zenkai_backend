const Library = require("../../models/library.models");
const Accounts = require("../../models/accounts.models");
const Anime = require("../../models/anime.models");
const Profile = require("../../models/profile.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const LOG_ACTIONS = require("../../utils/log.actions");
const { paginate, meta } = require("../../utils/pagination.util");
const { Op } = require("sequelize");

// Todos los comentarios, los mas nuevos primero. `q` busca en el texto y en el autor; `scope=episode`
// deja solo los de un episodio y `spoiler=1` solo los marcados como spoiler.
exports.list = catchAsync(async (req, res) => {
  const { page, limit, offset } = paginate(req.query);
  const { q, scope, spoiler } = req.query;

  const { count, rows } = await Library.Comment.findAndCountAll({
    where: {
      ...(scope === "episode" ? { episodeId: { [Op.ne]: null } } : {}),
      ...(scope === "anime" ? { episodeId: null } : {}),
      ...(spoiler === "1" ? { spoiler: true } : {}),
      ...(q ? {
        [Op.or]: [
          { body: { [Op.iLike]: `%${q}%` } },
          { "$account.username$": { [Op.iLike]: `%${q}%` } },
        ],
      } : {}),
    },
    attributes: ["id", "body", "spoiler", "episodeId", "createdAt"],
    include: [
      {
        model: Accounts.Account,
        as: "account",
        attributes: ["id", "username", "authority", "status"],
        include: [{ model: Profile.Profiles, as: "profile", attributes: ["nickname", "avatar"] }],
      },
      { model: Profile.Profiles, as: "profile", attributes: ["id", "nickname", "avatar"] },
      { model: Anime.Anime, as: "anime", attributes: ["id", "malId", "title"] },
      { model: Anime.Episode, as: "episode", attributes: ["id", "number", "title"] },
    ],
    order: [["createdAt", "DESC"], ["id", "DESC"]],
    limit,
    offset,
  });

  // El nombre y la foto son los del perfil que escribio el comentario.
  const data = rows.map((row) => {
    const item = row.toJSON();
    if (item.account && item.profile) item.account.profile = item.profile;
    return item;
  });

  return res.status(200).send({ data, pagination: meta({ page, limit, count }) });
});

// Quien modera no puede tocar el comentario de alguien con mas autoridad que el (un moderador no
// borra el de un administrador). Entre iguales si, y el propio siempre.
const find = async (req, res, next) => {
  const comment = await Library.Comment.findByPk(req.params.id, {
    include: [{ model: Accounts.Account, as: "account", attributes: ["id", "username", "authority"] }],
  });

  if (!comment) {
    res.status(404).send({ status: "error", message: "Comment not found" });
    return null;
  }

  const own = comment.accountId === req.sessionAccount.id;
  if (!own && (comment.account?.authority ?? 0) > req.sessionAccount.authority) {
    res.status(403).send({ status: "error", message: "You cannot moderate a comment from a higher authority" });
    return null;
  }

  return comment;
};

exports.remove = catchAsync(async (req, res, next) => {
  const comment = await find(req, res, next);
  if (!comment) return;

  await comment.destroy();

  services.logger.fromRequest(req, {
    action: LOG_ACTIONS.COMMENT_DELETE,
    targetId: comment.accountId,
    meta: { commentId: comment.id, animeId: comment.animeId, episodeId: comment.episodeId, body: comment.body.slice(0, 200) },
  });

  return res.status(200).send({ message: "Comment deleted" });
});

// Marcar o quitar la marca de spoiler (sin borrar el comentario).
exports.update = catchAsync(async (req, res, next) => {
  if (typeof req.body.spoiler !== "boolean") {
    return res.status(400).send({ status: "error", message: "spoiler must be a boolean" });
  }

  const comment = await find(req, res, next);
  if (!comment) return;

  await comment.update({ spoiler: req.body.spoiler });

  services.logger.fromRequest(req, {
    action: LOG_ACTIONS.COMMENT_UPDATE,
    targetId: comment.accountId,
    meta: { commentId: comment.id, spoiler: comment.spoiler },
  });

  return res.status(200).send({ id: comment.id, spoiler: comment.spoiler });
});
