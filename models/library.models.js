const { DataTypes } = require("sequelize");
const { db } = require("../database/config");

const Watchlist = db.define(
  "library_watchlist",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
      field: "id",
    },
    accountId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "accountId",
    },
    // Cada perfil de la cuenta tiene su propia biblioteca; `accountId` se conserva para saber de quien es.
    profileId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "profileId",
    },
    animeId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "animeId",
    },
    status: {
      type: DataTypes.ENUM('watching', 'planned', 'completed', 'on_hold', 'dropped'),
      allowNull: false,
      defaultValue: 'planned',
      field: "status",
    },
    // Se marca al agregar un titulo que todavia no se podia ver: cuando este completo se avisa
    // por correo y `notifiedAt` evita avisar dos veces.
    notifyOnReady: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "notifyOnReady",
    },
    notifiedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: "notifiedAt",
    },
  },
  {
    tableName: "library_watchlist",
    schema: "library",
    indexes: [{ unique: true, fields: ["profileId", "animeId"] }],
  }
);

const Favorite = db.define(
  "library_favorites",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
      field: "id",
    },
    accountId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "accountId",
    },
    // Cada perfil de la cuenta tiene su propia biblioteca; `accountId` se conserva para saber de quien es.
    profileId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "profileId",
    },
    animeId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "animeId",
    },
  },
  {
    tableName: "library_favorites",
    schema: "library",
    indexes: [{ unique: true, fields: ["profileId", "animeId"] }],
  }
);

// One row per (profile, episode), updated in place as the viewer advances.
// This is what feeds the "continue watching" rail on the home page.
const History = db.define(
  "library_history",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
      field: "id",
    },
    accountId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "accountId",
    },
    // Cada perfil de la cuenta tiene su propia biblioteca; `accountId` se conserva para saber de quien es.
    profileId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "profileId",
    },
    animeId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "animeId",
    },
    episodeId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "episodeId",
    },
    progress: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      field: "progress",
    },
    duration: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "duration",
    },
    completed: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "completed",
    },
    hiddenFromResume: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
  },
  {
    tableName: "library_history",
    schema: "library",
    indexes: [{ unique: true, fields: ["profileId", "episodeId"] }],
  }
);

const Rating = db.define(
  "library_ratings",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
      field: "id",
    },
    accountId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "accountId",
    },
    // Cada perfil de la cuenta tiene su propia biblioteca; `accountId` se conserva para saber de quien es.
    profileId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "profileId",
    },
    animeId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "animeId",
    },
    score: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "score",
    },
  },
  {
    tableName: "library_ratings",
    schema: "library",
    indexes: [{ unique: true, fields: ["profileId", "animeId"] }],
  }
);

const Comment = db.define(
  "library_comments",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
      field: "id",
    },
    accountId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "accountId",
    },
    // Cada perfil de la cuenta tiene su propia biblioteca; `accountId` se conserva para saber de quien es.
    profileId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "profileId",
    },
    animeId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "animeId",
    },
    episodeId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "episodeId",
    },
    body: {
      type: DataTypes.TEXT,
      allowNull: false,
      field: "body",
    },
    spoiler: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "spoiler",
    },
  },
  { tableName: "library_comments", schema: "library", indexes: [{ fields: ["profileId"] }] }
);

// ─── Manga ────────────────────────────────────────────────────────────────────
// La biblioteca de lectura es aparte de la de anime (otras tablas) pero igual de personal: cada perfil
// tiene la suya. Mismo patron que arriba, cambiando animeId/episodeId por mangaId/chapterId.

const own = {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
  accountId: { type: DataTypes.INTEGER, allowNull: false },
  profileId: { type: DataTypes.INTEGER, allowNull: false },
  mangaId: { type: DataTypes.INTEGER, allowNull: false },
};

const ReadList = db.define(
  "library_manga_list",
  {
    ...own,
    status: {
      type: DataTypes.ENUM('reading', 'planned', 'completed', 'on_hold', 'dropped'),
      allowNull: false,
      defaultValue: 'planned',
    },
  },
  { tableName: "library_manga_list", schema: "library", indexes: [{ unique: true, fields: ["profileId", "mangaId"] }] }
);

const ReadFavorite = db.define(
  "library_manga_favorites",
  { ...own },
  { tableName: "library_manga_favorites", schema: "library", indexes: [{ unique: true, fields: ["profileId", "mangaId"] }] }
);

// Una fila por (perfil, capitulo), que se actualiza al avanzar. Su fecha de creacion es tambien lo que
// cuenta para el limite diario de capitulos del plan gratuito.
const ReadHistory = db.define(
  "library_manga_history",
  {
    ...own,
    chapterId: { type: DataTypes.INTEGER, allowNull: false },
    // Ultima pagina vista (1 es la primera) y total de paginas en ese momento.
    page: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    pages: { type: DataTypes.INTEGER, allowNull: true },
    completed: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    hiddenFromResume: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  {
    tableName: "library_manga_history",
    schema: "library",
    indexes: [{ unique: true, fields: ["profileId", "chapterId"] }, { fields: ["accountId", "createdAt"] }],
  }
);

const ReadRating = db.define(
  "library_manga_ratings",
  { ...own, score: { type: DataTypes.INTEGER, allowNull: false } },
  { tableName: "library_manga_ratings", schema: "library", indexes: [{ unique: true, fields: ["profileId", "mangaId"] }] }
);

const ReadComment = db.define(
  "library_manga_comments",
  {
    ...own,
    chapterId: { type: DataTypes.INTEGER, allowNull: true },
    body: { type: DataTypes.TEXT, allowNull: false },
    spoiler: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: "library_manga_comments", schema: "library", indexes: [{ fields: ["profileId"] }, { fields: ["mangaId"] }] }
);

module.exports = { Watchlist, Favorite, History, Rating, Comment, ReadList, ReadFavorite, ReadHistory, ReadRating, ReadComment };
