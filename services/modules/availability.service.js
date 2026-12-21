const { Op } = require("sequelize");
const { db } = require("../../database/config");
const Anime = require("../../models/anime.models");

// Cuanto de un titulo se puede ver ya. "Episodio listo" = visible y con al menos una fuente activa
// (las filas de episodios existen desde que se sincroniza la ficha, mucho antes de subir el video).
//
// `total` es lo que debe haber para darlo por completo: lo que diga MAL o, si se conocen mas
// episodios que eso, los que hay. `complete` exige al menos uno.
//
// Devuelve una fila por cada id pedido, en el mismo orden.
const stats = async (animeIds) => {
  if (!animeIds.length) return [];

  const [rows, animes] = await Promise.all([
    db.query(
      `SELECT e."animeId" AS "animeId",
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM anime.anime_sources s WHERE s."episodeId" = e.id AND s.active = true
              ))::int AS playable
         FROM anime.anime_episodes e
        WHERE e."animeId" IN (:ids) AND e.visible = true
        GROUP BY e."animeId"`,
      { replacements: { ids: animeIds }, type: db.QueryTypes.SELECT },
    ),
    Anime.Anime.findAll({ where: { id: { [Op.in]: animeIds } }, attributes: ["id", "episodesCount"], raw: true }),
  ]);

  return animeIds.map((id) => {
    const row = rows.find((item) => item.animeId === id);
    const declared = animes.find((item) => item.id === id)?.episodesCount ?? 0;
    const playable = row?.playable ?? 0;
    const total = Math.max(declared, row?.total ?? 0);

    return { animeId: id, playable, total, complete: playable > 0 && playable >= total };
  });
};

module.exports = { stats };
