const crypto = require("crypto");
const { db } = require("../../database/config");
const Accounts = require("../../models/accounts.models");
const Profile = require("../../models/profile.models");
const Library = require("../../models/library.models");
const { hash } = require("../../utils/hash.util");
const cloudinary = require("./cloudinary.service");

// ─── Cuenta de demostracion ──────────────────────────────────────────────────
//
// Una cuenta publica cuyos datos se muestran en el login. Para que nadie la use como cuenta de
// verdad, cada HOURS horas cambia la contrasena y se deja como recien creada.

const USERNAME = "demo";
const EMAIL = "demo@zenkai.cyberstein.dev";

// Solo existe en el entorno de desarrollo: sus datos son publicos, no deben estar en produccion.
const enabled = () => process.env.NODE_ENV === "development" && process.env.DEMO_ENABLED !== "false";

const HOURS = Math.max(1, Number(process.env.DEMO_RESET_HOURS) || 24);
const INTERVAL_MS = HOURS * 60 * 60 * 1000;

// Sin caracteres que se confundan al copiarlos a mano (0/O, 1/l/I). Cumple la regla de
// contrasenas de la app (mayuscula, minuscula y numero): se garantiza una de cada.
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const DIGIT = "23456789";

const pick = (set) => set[crypto.randomInt(set.length)];

const generate = () => {
  const chars = [pick(UPPER), pick(LOWER), pick(DIGIT), ...Array.from({ length: 7 }, () => pick(UPPER + LOWER + DIGIT))];

  // Fisher-Yates para que las tres garantizadas no queden siempre al principio.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join("");
};

const record = () => Accounts.Demo.findOne();

const isDemo = async (accountId) => enabled() && Boolean(await Accounts.Demo.findOne({ where: { accountId } }));

// Lo que muestra el login. `null` si la cuenta demo esta desactivada o aun no existe.
const credentials = async () => {
  if (!enabled()) return null;

  const row = await record();
  if (!row) return null;

  return {
    username: USERNAME,
    email: EMAIL,
    password: row.password,
    resetsAt: new Date(row.rotatedAt.getTime() + INTERVAL_MS),
  };
};

// Toca cambiar la contrasena (o la cuenta aun no existe).
const due = async () => {
  if (!enabled()) return false;

  const row = await record();
  return !row || Date.now() - row.rotatedAt.getTime() >= INTERVAL_MS;
};

// Crea la cuenta si falta; si ya existe, la deja como esta.
const ensure = async () => {
  if (!enabled()) return "DISABLED";
  if (await record()) return "EXISTING";

  await rebuild();
  return "SYNC";
};

// Contrasena nueva y la cuenta como recien registrada, todo o nada.
const rebuild = async () => {
  const password = generate();
  const hashed = await hash(password);

  // Las fotos que subio quien la uso (de todos sus perfiles): se borran de Cloudinary despues, ya con
  // el reinicio confirmado.
  const previous = (await Profile.Profiles.findAll({
    where: { accountId: (await Accounts.Account.findOne({ where: { username: USERNAME }, attributes: ["id"] }))?.id ?? 0 },
    attributes: ["avatar"],
  })).map((profile) => profile.avatar).filter(Boolean);

  await db.transaction(async (transaction) => {
    let account = await Accounts.Account.findOne({
      where: { username: USERNAME },
      transaction,
    });

    const fields = {
      email: EMAIL,
      username: USERNAME,
      password: hashed,
      authority: 10000,
      status: "active",
      verified: true,
      lastLogin: null,
      // Si alguien activo el doble factor en la cuenta publica, el reinicio lo quita: la contrasena
      // se muestra en el login y no puede quedar un segundo factor ajeno.
      twoFactorEnabled: false,
      twoFactorSecret: null,
      twoFactorBackupCodes: null,
    };

    if (account) await account.update(fields, { transaction });
    else account = await Accounts.Account.create(fields, { transaction });

    const where = { accountId: account.id };

    // Lo que dejo quien la uso: sesiones, biblioteca, historial, votos y comentarios.
    await Promise.all([
      Accounts.Session.destroy({ where, transaction }),
      Accounts.TrustedDevice.destroy({ where, transaction }),
      Accounts.Code.destroy({ where, transaction }),
      Library.Watchlist.destroy({ where, transaction }),
      Library.Favorite.destroy({ where, transaction }),
      Library.History.destroy({ where, transaction }),
      Library.Rating.destroy({ where, transaction }),
      Library.Comment.destroy({ where, transaction }),
      Library.ReadList.destroy({ where, transaction }),
      Library.ReadFavorite.destroy({ where, transaction }),
      Library.ReadHistory.destroy({ where, transaction }),
      Library.ReadRating.destroy({ where, transaction }),
      Library.ReadComment.destroy({ where, transaction }),
    ]);

    // Perfiles: se borran TODOS los de la cuenta (los que creo quien la uso, con su PIN y su foto) y
    // vuelve a quedar solo el principal, con las preferencias de fabrica (valores por defecto del modelo).
    await Profile.Profiles.destroy({ where, transaction });
    await Profile.Profiles.create({ accountId: account.id, nickname: USERNAME, isMain: true }, { transaction });

    const values = { accountId: account.id, password, rotatedAt: new Date() };
    const row = await Accounts.Demo.findOne({ where, transaction });

    if (row) await row.update(values, { transaction });
    else await Accounts.Demo.create(values, { transaction });
  });

  await Promise.all(previous.map((url) => cloudinary.destroy(url)));
};

module.exports = { HOURS, USERNAME, EMAIL, enabled, isDemo, credentials, due, ensure, rebuild };
