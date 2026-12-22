const { DataTypes } = require("sequelize");
const { db } = require("../database/config");

// Espejo local del catalogo de manga de MyAnimeList. Los capitulos y sus paginas no vienen de ahi:
// los sube la app uploader (imagenes en R2) y quedan registrados en `manga_chapters` y `manga_pages`.
const Manga = db.define(
  "manga_manga",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
    malId: { type: DataTypes.INTEGER, allowNull: false, unique: true },
    title: { type: DataTypes.STRING, allowNull: false },
    titleEnglish: { type: DataTypes.STRING, allowNull: true },
    titleJapanese: { type: DataTypes.STRING, allowNull: true },
    slug: { type: DataTypes.STRING, allowNull: false, unique: true },
    synopsis: { type: DataTypes.TEXT, allowNull: true },
    // manga, manhwa, manhua, novel, light_novel, one_shot, doujinshi...
    type: { type: DataTypes.STRING, allowNull: true },
    status: { type: DataTypes.STRING, allowNull: true },
    volumes: { type: DataTypes.INTEGER, allowNull: true },
    // "chaptersCount" y no "chapters": ese alias lo ocupa la asociacion con manga_chapters.
    chaptersCount: { type: DataTypes.INTEGER, allowNull: true },
    authors: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    serialization: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    // +18 (clasificacion `nsfw` de MAL en negro o genero Hentai/Erotica): se guarda calculado.
    adult: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Clasificacion `nsfw` de MAL (white, gray, black): un perfil infantil solo ve `white`.
    rating: { type: DataTypes.STRING(10), allowNull: true },
    score: { type: DataTypes.FLOAT, allowNull: true },
    rank: { type: DataTypes.INTEGER, allowNull: true },
    popularity: { type: DataTypes.INTEGER, allowNull: true },
    members: { type: DataTypes.INTEGER, allowNull: true },
    scoredBy: { type: DataTypes.INTEGER, allowNull: true },
    year: { type: DataTypes.INTEGER, allowNull: true },
    publishedFrom: { type: DataTypes.DATE, allowNull: true },
    publishedTo: { type: DataTypes.DATE, allowNull: true },
    image: { type: DataTypes.TEXT, allowNull: true },
    titles: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    // Sentido de lectura por defecto: `rtl` (manga, de derecha a izquierda) o `ltr` (manhwa, manhua, comics).
    readingDirection: { type: DataTypes.ENUM("rtl", "ltr"), allowNull: false, defaultValue: "rtl" },
    // Idioma principal: el que se abre por defecto (si el lector no tiene uno recordado). Nulo: español o el primero.
    defaultLanguage: { type: DataTypes.STRING(16), allowNull: true },
    // Oculto desde el panel: para la web es como si no existiera.
    visible: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    syncedAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "manga_manga",
    schema: "manga",
    indexes: [{ fields: ["adult"] }, { fields: ["popularity"] }],
  }
);

const Genre = db.define(
  "manga_genres",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
    malId: { type: DataTypes.INTEGER, allowNull: false, unique: true },
    name: { type: DataTypes.STRING, allowNull: false },
    slug: { type: DataTypes.STRING, allowNull: false },
  },
  { tableName: "manga_genres", schema: "manga" }
);

const MangaGenre = db.define(
  "manga_manga_genres",
  {
    mangaId: { type: DataTypes.INTEGER, allowNull: false, primaryKey: true },
    genreId: { type: DataTypes.INTEGER, allowNull: false, primaryKey: true },
  },
  { tableName: "manga_manga_genres", schema: "manga", timestamps: false }
);

const Chapter = db.define(
  "manga_chapters",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
    mangaId: { type: DataTypes.INTEGER, allowNull: false },
    // Decimal: existen capitulos 10.5 y extras entre medias.
    number: { type: DataTypes.FLOAT, allowNull: false },
    // Idioma de las paginas (codigo como en las pistas de anime: "es", "en", "es-419"...). El mismo numero puede
    // existir en varios idiomas; los que ya estaban subidos son en español.
    language: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "es" },
    languageLabel: { type: DataTypes.STRING(80), allowNull: true },   // nombre visible del idioma; vacio = el de su codigo
    title: { type: DataTypes.STRING, allowNull: true },
    volume: { type: DataTypes.INTEGER, allowNull: true },
    pageCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // Se publica cuando termina la subida: mientras tanto no se lista.
    visible: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    publishedAt: { type: DataTypes.DATE, allowNull: true },
    // Acceso adelantado: hasta esta fecha solo lo leen los planes con `early`.
    earlyUntil: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "manga_chapters",
    schema: "manga",
    indexes: [{ unique: true, fields: ["mangaId", "number", "language"] }],
  }
);

const Page = db.define(
  "manga_pages",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
    chapterId: { type: DataTypes.INTEGER, allowNull: false },
    number: { type: DataTypes.INTEGER, allowNull: false },
    url: { type: DataTypes.TEXT, allowNull: false },
    width: { type: DataTypes.INTEGER, allowNull: true },
    height: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "manga_pages",
    schema: "manga",
    timestamps: false,
    indexes: [{ unique: true, fields: ["chapterId", "number"] }],
  }
);

module.exports = { Manga, Genre, MangaGenre, Chapter, Page };
