const { slugify } = require("./anime.util");

// La API oficial de MAL escribe estos valores en minusculas con guion bajo; en base se guarda el
// texto legible que ya usa Jikan, que es lo que muestra y filtra el frontend.
const MAL_TYPES = {
  manga: 'Manga', novel: 'Novel', one_shot: 'One-shot', doujinshi: 'Doujinshi',
  manhwa: 'Manhwa', manhua: 'Manhua', oel: 'OEL', light_novel: 'Light Novel',
};

const MAL_STATUS = {
  finished: 'Finished',
  currently_publishing: 'Publishing',
  not_yet_published: 'Not yet published',
  on_hiatus: 'On Hiatus',
  discontinued: 'Discontinued',
};

// Se leen de izquierda a derecha: manhwa, manhua y OEL. El manga japones va al reves.
const LTR = new Set(['manhwa', 'manhua', 'oel']);

// Hentai (12) y Erotica (49): son los generos explicitos de MAL. La clasificacion `nsfw` de la
// propia ficha ("white" | "gray" | "black") manda: "black" es contenido explicito.
const ADULT_GENRES = new Set([12, 49]);

const isAdult = (nsfw, genres = []) =>
  nsfw === 'black' || genres.some((genre) => ADULT_GENRES.has(genre.id ?? genre.mal_id));

const date = (value) => {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const fromMal = (node) => ({
  malId: node.id,
  title: node.title,
  titleEnglish: node.alternative_titles?.en || null,
  titleJapanese: node.alternative_titles?.ja || null,
  slug: `${slugify(node.title)}-${node.id}`,
  synopsis: node.synopsis ?? null,
  type: MAL_TYPES[node.media_type] ?? node.media_type ?? null,
  status: MAL_STATUS[node.status] ?? node.status ?? null,
  volumes: node.num_volumes || null,
  chaptersCount: node.num_chapters || null,
  authors: (node.authors ?? []).map(({ node: author, role }) => ({
    id: author?.id ?? null,
    name: [author?.first_name, author?.last_name].filter(Boolean).join(' '),
    role: role ?? null,
  })).filter((author) => author.name),
  serialization: (node.serialization ?? []).map(({ node: magazine }) => ({ id: magazine?.id ?? null, name: magazine?.name })).filter((magazine) => magazine.name),
  adult: isAdult(node.nsfw, node.genres),
  rating: node.nsfw ?? null,
  score: node.mean ?? null,
  rank: node.rank ?? null,
  popularity: node.popularity ?? null,
  members: node.num_list_users ?? null,
  scoredBy: node.num_scoring_users ?? null,
  year: date(node.start_date)?.getUTCFullYear() ?? null,
  publishedFrom: date(node.start_date),
  publishedTo: date(node.end_date),
  image: node.main_picture?.large ?? node.main_picture?.medium ?? null,
  titles: (node.alternative_titles?.synonyms ?? []).map((title) => ({ type: 'Synonym', title })),
  readingDirection: LTR.has(node.media_type) ? 'ltr' : 'rtl',
  syncedAt: new Date(),
});

const genresFromMal = (node) =>
  (node.genres ?? []).map(({ id, name }) => ({ malId: id, name, slug: slugify(name) }));

module.exports = { fromMal, genresFromMal, isAdult };
