const { DataTypes } = require("sequelize");
const { db } = require("../database/config");

const Profiles = db.define(
  "profile_profiles",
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
    // El perfil con el que se crea la cuenta: no se puede eliminar y es el que se usa si no se eligio otro.
    isMain: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "isMain",
    },
    // Perfil infantil: nunca ve contenido +18 y no entra a los ajustes de la cuenta.
    isKids: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "isKids",
    },
    // Hash scrypt del PIN (salt:hash). Nunca sale en una respuesta: su lectura normal devuelve
    // undefined (asi tampoco sale al serializar un perfil incluido en otra consulta) y el servicio
    // lo lee con getDataValue.
    pinHash: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "pinHash",
      get() { return undefined; },
    },
    // Lo unico del PIN que sabe el cliente: si el perfil tiene uno.
    hasPin: {
      type: DataTypes.VIRTUAL,
      get() { return Boolean(this.getDataValue("pinHash")); },
    },
    nickname: {
      type: DataTypes.STRING,
      allowNull: true,
      field: "nickname",
    },
    avatar: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "avatar",
    },
    cover: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "cover",
    },
    bio: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "bio",
    },
    country: {
      type: DataTypes.STRING,
      allowNull: true,
      field: "country",
    },
    language: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: 'es',
      field: "language",
    },
    // Player defaults the client restores on every episode.
    preferences: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: { autoplay: true, autoNext: true, quality: 'auto', language: 'sub' },
      field: "preferences",
    },
  },
  {
    tableName: "profile_profiles",
    schema: "profile",
    indexes: [{ fields: ["accountId"] }],
  }
);

module.exports = { Profiles };
