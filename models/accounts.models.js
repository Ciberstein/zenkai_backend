const { DataTypes } = require("sequelize");
const { db } = require("../database/config");

const Account = db.define(
  "accounts_accounts",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
      field: "id",
    },
    email: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
      field: "email",
    },
    username: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
      field: "username",
    },
    password: {
      type: DataTypes.STRING,
      allowNull: false,
      field: "password",
    },
    // Numeric level instead of a role string so permission checks stay a
    // single comparison (>= 30000 is staff, >= 40000 is admin).
    authority: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 10000,
      field: "authority",
    },
    status: {
      type: DataTypes.ENUM('active', 'pending', 'banned'),
      allowNull: false,
      defaultValue: 'active',
      field: "status",
    },
    verified: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "verified",
    },
    lastLogin: {
      type: DataTypes.DATE,
      allowNull: true,
      field: "lastLogin",
    },
    twoFactorEnabled: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "twoFactorEnabled",
    },
    // Secreto TOTP cifrado (AES-256-GCM). Mientras twoFactorEnabled sea false es solo un alta pendiente.
    twoFactorSecret: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "twoFactorSecret",
    },
    // Huellas sha256 de los codigos de respaldo que aun no se han usado.
    twoFactorBackupCodes: {
      type: DataTypes.JSONB,
      allowNull: true,
      field: "twoFactorBackupCodes",
    },
  },
  {
    tableName: "accounts_accounts",
    schema: "accounts",
    // El secreto y los codigos de respaldo nunca salen en consultas normales; se piden con .unscoped().
    defaultScope: {
      attributes: { exclude: ["twoFactorSecret", "twoFactorBackupCodes"] },
    },
  }
);

const Session = db.define(
  "accounts_sessions",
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
    token: {
      type: DataTypes.TEXT,
      allowNull: false,
      field: "token",
    },
    ip: {
      type: DataTypes.STRING,
      allowNull: true,
      field: "ip",
    },
    agent: {
      type: DataTypes.STRING,
      allowNull: true,
      field: "agent",
    },
    expiresAt: {
      type: DataTypes.DATE,
      allowNull: false,
      field: "expiresAt",
    },
    // Una sesion es una "familia" de tokens de refresco: cada renovacion crea una fila nueva con la
    // misma familia. Es lo que se lista y se cierra, y va dentro del token de acceso (`sid`).
    family: {
      type: DataTypes.UUID,
      allowNull: false,
      defaultValue: DataTypes.UUIDV4,
      field: "family",
    },
    startedAt: { type: DataTypes.DATE, allowNull: true, field: "startedAt" },
    browser: { type: DataTypes.STRING(40), allowNull: true, field: "browser" },
    os: { type: DataTypes.STRING(40), allowNull: true, field: "os" },
    deviceType: { type: DataTypes.STRING(10), allowNull: true, field: "deviceType" },
    location: { type: DataTypes.STRING(120), allowNull: true, field: "location" },
  },
  { tableName: "accounts_sessions", schema: "accounts" }
);

// Dispositivos que se saltan el segundo factor. El navegador guarda el token en una cookie y aqui
// solo queda su huella.
const TrustedDevice = db.define(
  "accounts_trusted_devices",
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4, allowNull: false, field: "id" },
    accountId: { type: DataTypes.INTEGER, allowNull: false, field: "accountId" },
    tokenHash: { type: DataTypes.STRING(64), allowNull: false, field: "tokenHash" },
    browser: { type: DataTypes.STRING(40), allowNull: true, field: "browser" },
    os: { type: DataTypes.STRING(40), allowNull: true, field: "os" },
    deviceType: { type: DataTypes.STRING(10), allowNull: true, field: "deviceType" },
    ip: { type: DataTypes.STRING(64), allowNull: true, field: "ip" },
    location: { type: DataTypes.STRING(120), allowNull: true, field: "location" },
    lastUsedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: "lastUsedAt" },
    expiresAt: { type: DataTypes.DATE, allowNull: false, field: "expiresAt" },
  },
  { tableName: "accounts_trusted_devices", schema: "accounts" }
);

// Codigo de un solo uso enviado por correo (verificar el correo al crear la cuenta; `purpose`
// deja sitio para otros usos, como recuperar la contrasena). Se guarda su huella, nunca el
// codigo; un solo codigo vigente por cuenta y uso.
const Code = db.define(
  "accounts_codes",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false, field: "id" },
    accountId: { type: DataTypes.INTEGER, allowNull: false, field: "accountId" },
    purpose: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "verify", field: "purpose" },
    hash: { type: DataTypes.STRING(64), allowNull: false, field: "hash" },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "attempts" },
    expiresAt: { type: DataTypes.DATE, allowNull: false, field: "expiresAt" },
    sentAt: { type: DataTypes.DATE, allowNull: false, field: "sentAt" },
  },
  {
    tableName: "accounts_codes",
    schema: "accounts",
    indexes: [{ unique: true, fields: ["accountId", "purpose"] }],
  }
);

const Role = db.define(
  "accounts_roles",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
      field: "id",
    },
    title: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
      field: "title",
    },
    authority: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "authority",
    },
    color: {
      type: DataTypes.STRING,
      allowNull: true,
      field: "color",
    },
  },
  { tableName: "accounts_roles", schema: "accounts" }
);

// La cuenta de demostracion publica: su contrasena se muestra en el login, asi que aqui se guarda
// tal cual (no protege nada: cualquiera puede verla). Una sola fila.
const Demo = db.define(
  "accounts_demo",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false, field: "id" },
    accountId: { type: DataTypes.INTEGER, allowNull: false, unique: true, field: "accountId" },
    password: { type: DataTypes.STRING, allowNull: false, field: "password" },
    rotatedAt: { type: DataTypes.DATE, allowNull: false, field: "rotatedAt" },
  },
  { tableName: "accounts_demo", schema: "accounts" }
);

module.exports = { Account, Session, TrustedDevice, Code, Role, Demo };
