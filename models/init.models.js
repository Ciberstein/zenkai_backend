const Accounts = require("./accounts.models");
const Profile = require("./profile.models");
const Anime = require("./anime.models");
const Library = require("./library.models");
const App = require("./app.models");
const Billing = require("./billing.models");

const init = () => {

  /* APP RELATIONSHIPS */

  App.Config.belongsTo(App.Category, {
    foreignKey: 'categoryId',
    as: 'category'
  });
  App.Category.hasMany(App.Config, {
    foreignKey: 'categoryId',
    as: 'items'
  });

  // Logs sobreviven al borrado de cuentas (audit trail): SET NULL en vez de CASCADE.

  Accounts.Account.hasMany(App.Log, {
    onDelete: 'SET NULL',
    foreignKey: 'actorId',
    as: 'logs_as_actor',
  });
  App.Log.belongsTo(Accounts.Account, {
    foreignKey: 'actorId',
    as: 'actor',
  });

  Accounts.Account.hasMany(App.Log, {
    onDelete: 'SET NULL',
    foreignKey: 'targetId',
    as: 'logs_as_target',
  });
  App.Log.belongsTo(Accounts.Account, {
    foreignKey: 'targetId',
    as: 'target',
  });

  /* END APP RELATIONSHIPS */

  /* ACCOUNT RELATIONSHIPS */

  // Una cuenta tiene varios perfiles. `profile` es siempre el principal (el que se crea con la
  // cuenta); el perfil que se esta usando en cada peticion lo resuelve el middleware de sesion.
  Accounts.Account.hasOne(Profile.Profiles, {
    onDelete: 'CASCADE',
    foreignKey: 'accountId',
    scope: { isMain: true },
    as: 'profile',
  });
  Accounts.Account.hasMany(Profile.Profiles, {
    onDelete: 'CASCADE',
    foreignKey: 'accountId',
    as: 'profiles',
  });
  Profile.Profiles.belongsTo(Accounts.Account, {
    foreignKey: 'accountId',
    as: 'account',
  });

  Accounts.Account.hasMany(Accounts.Session, {
    onDelete: 'CASCADE',
    foreignKey: 'accountId',
    as: 'sessions',
  });
  Accounts.Session.belongsTo(Accounts.Account, {
    foreignKey: 'accountId',
    as: 'account',
  });

  Accounts.Account.hasOne(Billing.Subscription, {
    onDelete: 'CASCADE',
    foreignKey: 'accountId',
    as: 'subscription',
  });
  Billing.Subscription.belongsTo(Accounts.Account, {
    foreignKey: 'accountId',
    as: 'account',
  });

  Billing.Plan.hasMany(Billing.Subscription, {
    foreignKey: 'planId',
    as: 'subscriptions',
  });
  Billing.Subscription.belongsTo(Billing.Plan, {
    foreignKey: 'planId',
    as: 'plan',
  });

  Accounts.Account.hasMany(Accounts.Code, {
    onDelete: 'CASCADE',
    foreignKey: 'accountId',
    as: 'codes',
  });
  Accounts.Code.belongsTo(Accounts.Account, {
    foreignKey: 'accountId',
    as: 'account',
  });

  /* END ACCOUNT RELATIONSHIPS */

  /* ANIME RELATIONSHIPS */

  Anime.Anime.belongsToMany(Anime.Genre, {
    through: Anime.AnimeGenre,
    foreignKey: 'animeId',
    otherKey: 'genreId',
    as: 'genres',
  });
  Anime.Genre.belongsToMany(Anime.Anime, {
    through: Anime.AnimeGenre,
    foreignKey: 'genreId',
    otherKey: 'animeId',
    as: 'anime',
  });

  Anime.Anime.hasMany(Anime.Episode, {
    onDelete: 'CASCADE',
    foreignKey: 'animeId',
    as: 'episodes',
  });
  Anime.Episode.belongsTo(Anime.Anime, {
    foreignKey: 'animeId',
    as: 'anime',
  });

  Anime.Episode.hasMany(Anime.Source, {
    onDelete: 'CASCADE',
    foreignKey: 'episodeId',
    as: 'sources',
  });
  Anime.Source.belongsTo(Anime.Episode, {
    foreignKey: 'episodeId',
    as: 'episode',
  });

  Anime.Episode.hasMany(Anime.Subtitle, {
    onDelete: 'CASCADE',
    foreignKey: 'episodeId',
    as: 'subtitles',
  });
  Anime.Subtitle.belongsTo(Anime.Episode, {
    foreignKey: 'episodeId',
    as: 'episode',
  });

  Anime.Episode.hasMany(Anime.Segment, {
    onDelete: 'CASCADE',
    foreignKey: 'episodeId',
    as: 'segments',
  });
  Anime.Segment.belongsTo(Anime.Episode, {
    foreignKey: 'episodeId',
    as: 'episode',
  });

  Anime.Episode.hasMany(Anime.Upload, {
    onDelete: 'CASCADE',
    foreignKey: 'episodeId',
    as: 'uploads',
  });
  Anime.Upload.belongsTo(Anime.Episode, {
    foreignKey: 'episodeId',
    as: 'episode',
  });

  /* END ANIME RELATIONSHIPS */

  /* LIBRARY RELATIONSHIPS */

  Accounts.Account.hasMany(Library.Watchlist, {
    onDelete: 'CASCADE',
    foreignKey: 'accountId',
    as: 'watchlist',
  });
  Library.Watchlist.belongsTo(Accounts.Account, {
    foreignKey: 'accountId',
    as: 'account',
  });
  Library.Watchlist.belongsTo(Anime.Anime, {
    foreignKey: 'animeId',
    as: 'anime',
  });
  Anime.Anime.hasMany(Library.Watchlist, {
    onDelete: 'CASCADE',
    foreignKey: 'animeId',
    as: 'watchlist',
  });

  Accounts.Account.hasMany(Library.Favorite, {
    onDelete: 'CASCADE',
    foreignKey: 'accountId',
    as: 'favorites',
  });
  Library.Favorite.belongsTo(Accounts.Account, {
    foreignKey: 'accountId',
    as: 'account',
  });
  Library.Favorite.belongsTo(Anime.Anime, {
    foreignKey: 'animeId',
    as: 'anime',
  });
  Anime.Anime.hasMany(Library.Favorite, {
    onDelete: 'CASCADE',
    foreignKey: 'animeId',
    as: 'favorites',
  });

  Accounts.Account.hasMany(Library.History, {
    onDelete: 'CASCADE',
    foreignKey: 'accountId',
    as: 'history',
  });
  Library.History.belongsTo(Accounts.Account, {
    foreignKey: 'accountId',
    as: 'account',
  });
  Library.History.belongsTo(Anime.Anime, {
    foreignKey: 'animeId',
    as: 'anime',
  });
  Library.History.belongsTo(Anime.Episode, {
    foreignKey: 'episodeId',
    as: 'episode',
  });
  Anime.Episode.hasMany(Library.History, {
    onDelete: 'CASCADE',
    foreignKey: 'episodeId',
    as: 'history',
  });

  Accounts.Account.hasMany(Library.Rating, {
    onDelete: 'CASCADE',
    foreignKey: 'accountId',
    as: 'ratings',
  });
  Library.Rating.belongsTo(Accounts.Account, {
    foreignKey: 'accountId',
    as: 'account',
  });
  Library.Rating.belongsTo(Anime.Anime, {
    foreignKey: 'animeId',
    as: 'anime',
  });
  Anime.Anime.hasMany(Library.Rating, {
    onDelete: 'CASCADE',
    foreignKey: 'animeId',
    as: 'ratings',
  });

  Accounts.Account.hasMany(Library.Comment, {
    onDelete: 'CASCADE',
    foreignKey: 'accountId',
    as: 'comments',
  });
  Library.Comment.belongsTo(Accounts.Account, {
    foreignKey: 'accountId',
    as: 'account',
  });
  Library.Comment.belongsTo(Anime.Anime, {
    foreignKey: 'animeId',
    as: 'anime',
  });
  Anime.Anime.hasMany(Library.Comment, {
    onDelete: 'CASCADE',
    foreignKey: 'animeId',
    as: 'comments',
  });
  Library.Comment.belongsTo(Anime.Episode, {
    foreignKey: 'episodeId',
    as: 'episode',
  });
  Anime.Episode.hasMany(Library.Comment, {
    onDelete: 'CASCADE',
    foreignKey: 'episodeId',
    as: 'comments',
  });

  Profile.Profiles.hasMany(Library.Watchlist, {
    onDelete: 'CASCADE',
    foreignKey: 'profileId',
    as: 'watchlist',
  });
  Library.Watchlist.belongsTo(Profile.Profiles, {
    foreignKey: 'profileId',
    as: 'profile',
  });

  Profile.Profiles.hasMany(Library.Favorite, {
    onDelete: 'CASCADE',
    foreignKey: 'profileId',
    as: 'favorites',
  });
  Library.Favorite.belongsTo(Profile.Profiles, {
    foreignKey: 'profileId',
    as: 'profile',
  });

  Profile.Profiles.hasMany(Library.History, {
    onDelete: 'CASCADE',
    foreignKey: 'profileId',
    as: 'history',
  });
  Library.History.belongsTo(Profile.Profiles, {
    foreignKey: 'profileId',
    as: 'profile',
  });

  Profile.Profiles.hasMany(Library.Rating, {
    onDelete: 'CASCADE',
    foreignKey: 'profileId',
    as: 'ratings',
  });
  Library.Rating.belongsTo(Profile.Profiles, {
    foreignKey: 'profileId',
    as: 'profile',
  });

  Profile.Profiles.hasMany(Library.Comment, {
    onDelete: 'CASCADE',
    foreignKey: 'profileId',
    as: 'comments',
  });
  Library.Comment.belongsTo(Profile.Profiles, {
    foreignKey: 'profileId',
    as: 'profile',
  });

  /* END LIBRARY RELATIONSHIPS */

};

module.exports = init;
