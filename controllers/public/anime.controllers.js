const Anime = require("../../models/anime.models");
const Library = require("../../models/library.models");
const Accounts = require("../../models/accounts.models");
const Profile = require("../../models/profile.models");
const services = require("../../services");
const catchAsync = require("../../utils/catchAsync");
const { paginate } = require("../../utils/pagination.util");
const query = require("../../utils/catalog.query.util");
const { fromMal } = require("../../utils/anime.util");
const AppError = require("../../utils/appError");
const { canViewAdult } = require("../../utils/roles");
const { animeFilter, animeAllowed } = require("../../utils/kids.util");
const { Op } = require("sequelize");

const thumbnails = require("../../services/modules/thumbnails.service");

const { jikan, mal } = services;

// Dias tras los cuales una ficha se considera vieja y se revalida contra Jikan
// al visitarla. El catalogo entero lo mantiene al dia el cron.
const STALE_DAYS = 14;

const CARD_ATTRS = [
  "id", "malId", "slug", "title", "titleEnglish", "image", "score", "type",
  "episodesCount", "year", "season", "status", "popularity", "members", "adult",
];

const cards = (extra = []) => [...CARD_ATTRS, ...extra, [query.available, "available"]];

// La paginacion mantiene las claves de Jikan (`has_next_page`,
// `last_visible_page`) ademas de las nuestras: el frontend ya scrollea con
// ellas y no tiene por que enterarse de que ahora los datos son locales.
const pagination = ({ page, limit, count }) => {
  const pages = Math.ceil(count / limit) || 1;

  return {
    page,
    limit,
    total: count,
    pages,
    last_visible_page: pages,
    has_next_page: page < pages,
  };
};

// Busqueda contra Postgres. Ya no toca Jikan: sin limite de peticiones, con
// filtros combinables y funcionando aunque MyAnimeList este caido.
exports.search = catchAsync(async (req, res) => {
  const { page, limit, offset } = paginate(req.query);
  if (req.query.adult === "only" && !canViewAdult(req.sessionAccount)) {
    throw new AppError("Not found", 404);
  }

  const { q, genres, type, status, year, season, min_score, order_by, sort } = req.query;

  const where = { visible: true, ...animeFilter(req.sessionAccount), ...query.adult(req.query.adult) };

  if (q) where[Op.or] = query.byQuery(q);
  if (type) where.type = { [Op.iLike]: type };
  if (status) where.status = { [Op.iLike]: `%${status}%` };
  if (year) where.year = Number(year);
  if (season) where.season = String(season).toLowerCase();
  if (min_score) where.score = { [Op.gte]: Number(min_score) };

  const genreFilter = genres ? query.byGenres(genres) : null;
  if (genreFilter) where.id = { [Op.in]: genreFilter };

  const { count, rows } = await Anime.Anime.findAndCountAll({
    where,
    attributes: cards(),
    order: query.order(order_by, sort),
    limit,
    offset,
  });

  return res.status(200).send({ data: rows, pagination: pagination({ page, limit, count }) });
});

// Revalidacion perezosa: si la ficha lleva mucho sin tocarse se refresca al
// visitarla contra la API oficial, pero un fallo suyo no impide servirla — para
// eso la tenemos guardada.
const revalidate = async (anime) => {
  const age = Date.now() - new Date(anime.syncedAt ?? 0).getTime();
  if (age < STALE_DAYS * 86_400_000) return anime;

  try {
    await anime.update(fromMal(await mal.anime(anime.malId)));
    return anime.reload();
  } catch {
    return anime;
  }
};

// Nodo de la API oficial a la forma que ya consume el frontend.
const card = (node) => ({
  mal_id: node.id,
  title: node.title,
  image: node.main_picture?.large ?? node.main_picture?.medium ?? null,
  ...(node.relation ? { relation: node.relation } : {}),
  ...(node.start_date ? { year: Number(node.start_date.slice(0, 4)) } : {}),
  ...(node.media_type ? { type: node.media_type } : {}),
});

exports.anime = catchAsync(async (req, res) => {
  if (req.anime) {
    const anime = await revalidate(req.anime);

    return res.status(200).send({
      ...anime.toJSON(),
      mal_id: anime.malId,
      available: Boolean(req.available),
    });
  }

  // No esta en el espejo (entrada recien dada de alta en MAL): se pide en vivo
  // y se guarda, asi la siguiente visita ya sale de base.
  const detail = await mal.anime(req.malId);
  const [created] = await Anime.Anime.upsert(fromMal(detail), { returning: true });

  if ((created.adult && !canViewAdult(req.sessionAccount)) || !animeAllowed(created, req.sessionAccount)) {
    throw new AppError("Anime not found", 404);
  }

  return res.status(200).send({ ...created.toJSON(), mal_id: created.malId, available: false });
});

// Recomendaciones y relacionados salen de la misma peticion de la ficha, y no
// se replican en base: son colas largas que no justifican el espacio.
// Se devuelve la fila local cuando existe (trae `available` y nuestro slug) y
// la de MAL solo para lo que aun no este replicado.
const resolve = async (entries, account) => {
  const local = await Anime.Anime.findAll({
    where: { malId: entries.map((entry) => entry.id), visible: true },
    attributes: [...cards(), "rating"],
  });

  const byMal = new Map(local.map((row) => [row.malId, row]));

  // El +18 no aparece como recomendacion ni relacionado de un titulo normal.
  // En un perfil infantil solo lo que ya esta replicado y es apto: lo de MAL en vivo no trae clasificacion.
  return entries.filter((entry) => !byMal.get(entry.id)?.adult && (!account?.profile?.isKids || (byMal.has(entry.id) && animeAllowed(byMal.get(entry.id), account)))).map((entry) => {
    const row = byMal.get(entry.id);
    if (!row) return card(entry);

    return { ...row.toJSON(), mal_id: row.malId, ...(entry.relation ? { relation: entry.relation } : {}) };
  });
};

exports.recommendations = catchAsync(async (req, res) => {
  const detail = await mal.anime(req.malId).catch(() => null);
  if (!detail) return res.status(200).send([]);

  return res.status(200).send(await resolve(mal.recommendations(detail), req.sessionAccount));
});

// Secuelas, precuelas, peliculas, spin-offs... de la ficha, para saltar entre temporadas.
exports.related = catchAsync(async (req, res) => {
  const detail = await mal.anime(req.malId).catch(() => null);
  if (!detail) return res.status(200).send([]);

  return res.status(200).send(await resolve(mal.related(detail), req.sessionAccount));
});

// Unico dato de la ficha que sigue viniendo de Jikan: la API oficial ignora el
// campo `characters`.
exports.characters = catchAsync(async (req, res) => {
  const payload = await jikan.characters(req.malId).catch(() => null);

  return res.status(200).send(payload ? jikan.unwrap(payload) : []);
});

// Nuestra lista de episodios (la reproducible). El progreso se adjunta solo
// para un usuario con sesion, para que la grilla pinte la barra de continuar
// en una sola llamada.
//
// Sin `page` devuelve la lista entera (la usan el reproductor y los botones de anterior/siguiente).
// Con `page` (y `limit`, `sort=desc` para los mas nuevos primero) devuelve una pagina:
// `{ data, pagination, first, fillers }`, donde `first` es el numero del primer episodio de la serie
// y `fillers` cuantos son de relleno. Con `filler=hide` la pagina (y `first`) no los incluye.
exports.episodes = catchAsync(async (req, res) => {
  const where = { animeId: req.anime.id, visible: true };
  const attributes = ["id", "number", "title", "thumbnail", "duration", "filler", "recap", "aired"];
  const paged = req.query.page !== undefined;
  const direction = req.query.sort === "desc" ? "DESC" : "ASC";

  let episodes;
  let extra = {};

  if (paged) {
    const { page, limit, offset } = paginate(req.query);
    const shown = req.query.filler === "hide" ? { ...where, filler: { [Op.not]: true } } : where;
    const [{ count, rows }, first, fillers] = await Promise.all([
      Anime.Episode.findAndCountAll({ where: shown, attributes, order: [["number", direction]], limit, offset }),
      Anime.Episode.min("number", { where: shown }),
      Anime.Episode.count({ where: { ...where, filler: true } }),
    ]);

    episodes = rows;
    extra = { pagination: pagination({ page, limit, count }), first: first ?? null, fillers };
  } else {
    episodes = await Anime.Episode.findAll({ where, attributes, order: [["number", "ASC"]] });
  }

  // Episodios sin miniatura: se piden a Kitsu por detras (la proxima visita ya las tiene).
  if (thumbnails.due(req.anime, episodes)) {
    thumbnails.fillFromKitsu(Anime, req.anime).catch((err) => console.error(`[thumbnails] ${req.anime.malId}: ${err.message}`));
  }

  let data = episodes;

  if (req.sessionAccount) {
    const history = await Library.History.findAll({
      where: {
        profileId: req.profile.id,
        animeId: req.anime.id,
        ...(paged ? { episodeId: episodes.map((episode) => episode.id) } : {}),
      },
      attributes: ["episodeId", "progress", "duration", "completed"],
    });

    const byEpisode = new Map(history.map((row) => [row.episodeId, row]));

    data = episodes.map((episode) => ({
      ...episode.toJSON(),
      history: byEpisode.get(episode.id) ?? null,
    }));
  }

  return res.status(200).send(paged ? { data, ...extra } : data);
});

exports.episode = catchAsync(async (req, res) => {
  const episode = await Anime.Episode.findOne({
    where: { animeId: req.anime.id, number: Number(req.params.number), visible: true },
    include: [{
      model: Anime.Source,
      as: "sources",
      where: { active: true },
      required: false,
      attributes: ["id", "server", "url", "type", "quality", "language"],
    }, {
      model: Anime.Subtitle,
      as: "subtitles",
      where: { active: true },
      required: false,
      attributes: ["id", "language", "label", "url", "default"],
    }, {
      model: Anime.Segment,
      as: "segments",
      required: false,
      attributes: ["type", "start", "end"],
    }],
  });

  if (!episode) {
    return res.status(404).send({ status: "error", message: "Episode not found" });
  }

  // La web es publica, el reproductor no: un invitado recibe los datos del episodio (titulo,
  // miniatura…) pero ni las fuentes ni los subtitulos. `locked` le dice al frontend que muestre
  // la invitacion a iniciar sesion en vez del reproductor.
  if (!req.sessionAccount) {
    const { sources, subtitles, segments, ...basic } = episode.toJSON();

    return res.status(200).send({ ...basic, sources: [], subtitles: [], segments: [], locked: true });
  }

  // Con sesion se adjunta lo que el reproductor necesita para retomar el
  // episodio donde se dejo y saber si ya se vio.
  const history = await Library.History.findOne({
    where: { profileId: req.profile.id, episodeId: episode.id },
    attributes: ["progress", "duration", "completed"],
  });

  return res.status(200).send({ ...episode.toJSON(), history });
});

// El nombre y la foto de un comentario son los del perfil que lo escribio.
const withAuthor = (comment) => {
  const data = comment.toJSON();
  if (data.account && data.profile) data.account.profile = data.profile;
  return data;
};

exports.comments = catchAsync(async (req, res) => {
  const comments = await Library.Comment.findAll({
    where: { animeId: req.anime.id },
    attributes: ["id", "body", "spoiler", "episodeId", "createdAt"],
    order: [["createdAt", "DESC"]],
    include: [{
      as: 'account',
      model: Accounts.Account,
      attributes: ["id", "username", "authority"],
      include: [{ model: Profile.Profiles, as: "profile", attributes: ["nickname", "avatar"] }],
    }, {
      as: 'profile',
      model: Profile.Profiles,
      attributes: ["id", "nickname", "avatar"],
    }],
  });

  return res.status(200).send(comments.map(withAuthor));
});
