const { Op } = require("sequelize");

// Un perfil infantil solo ve lo apto para todos los publicos: en anime, clasificacion G, PG o PG-13
// ("G - All Ages", "PG - Children", "PG-13 - Teens 13 or older" en Jikan; "g", "pg", "pg_13" en MAL);
// en manga, la clasificacion `nsfw` "white" de MAL. Sin clasificacion se excluye: ante la duda, fuera.
// Es ademas del +18 (`adult`), que ya se separa por rol.
const SAFE_RATING = "^(pg[-_]13|pg|g)([^a-z0-9]|$)";
const SAFE_NSFW = "white";

const isKids = (account) => Boolean(account?.profile?.isKids);

// Condicion para el `where` de una consulta de anime / manga: vacia salvo en un perfil infantil.
const animeFilter = (account) => (isKids(account) ? { rating: { [Op.iRegexp]: SAFE_RATING } } : {});
const mangaFilter = (account) => (isKids(account) ? { rating: SAFE_NSFW } : {});

// Lo mismo para una fila ya cargada (fichas, listas de recomendados).
const animeAllowed = (anime, account) => !isKids(account) || new RegExp(SAFE_RATING, "i").test(anime?.rating ?? "");
const mangaAllowed = (manga, account) => !isKids(account) || manga?.rating === SAFE_NSFW;

module.exports = { isKids, animeFilter, mangaFilter, animeAllowed, mangaAllowed };
