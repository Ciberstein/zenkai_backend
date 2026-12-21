const crypto = require("crypto");
const { generateJWT, verifyJWT } = require("../../utils/jwt");
const Profile = require("../../models/profile.models");
const redis = require("./redis.service");
const auth = require("./auth.service");

// El perfil activo de cada navegador viaja en una cookie firmada (cuenta + perfil + sesion). Asi el
// PIN se comprueba en el servidor al elegir el perfil y no se puede saltar cambiando un numero en
// el cliente. Sin cookie (o con una que no vale) se usa el perfil principal.
const MAX_AGE = 365 * 86_400_000;

const PIN = /^\d{4}$/;

// Intentos de PIN: 5 fallos por perfil y 15 minutos. Con Redis caido se cuenta en memoria.
const MAX_TRIES = 5;
const WINDOW = 15 * 60;
const memory = new Map();

const tries = {
  key: (profileId) => `pin:${profileId}`,

  async count(profileId) {
    try {
      return Number(await redis.redis.get(this.key(profileId))) || 0;
    } catch {
      const hit = memory.get(profileId);
      return hit && hit.until > Date.now() ? hit.count : 0;
    }
  },

  async fail(profileId) {
    try {
      const key = this.key(profileId);
      const count = await redis.redis.incr(key);
      if (count === 1) await redis.redis.expire(key, WINDOW);
    } catch {
      const hit = memory.get(profileId);
      const live = hit && hit.until > Date.now();
      memory.set(profileId, { count: (live ? hit.count : 0) + 1, until: live ? hit.until : Date.now() + WINDOW * 1000 });
    }
  },

  async clear(profileId) {
    memory.delete(profileId);
    try { await redis.redis.del(this.key(profileId)); } catch { /* noop */ }
  },
};

const hashPin = (pin) => {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(pin, salt, 32).toString("hex")}`;
};

const matches = (stored, pin) => {
  const [salt, hash] = String(stored ?? "").split(":");
  if (!salt || !hash) return false;

  const expected = Buffer.from(hash, "hex");
  const given = crypto.scryptSync(String(pin ?? ""), salt, expected.length);

  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
};

// Comprueba el PIN de un perfil contando los fallos. Devuelve "ok" | "wrong" | "locked".
const verify = async (profile, pin) => {
  const stored = profile.getDataValue("pinHash");

  if (!stored) return "ok";
  if ((await tries.count(profile.id)) >= MAX_TRIES) return "locked";

  if (PIN.test(String(pin ?? "")) && matches(stored, pin)) {
    await tries.clear(profile.id);
    return "ok";
  }

  await tries.fail(profile.id);
  return (await tries.count(profile.id)) >= MAX_TRIES ? "locked" : "wrong";
};

// Deja elegido ese perfil en este navegador.
const select = async (res, account, profile, sid) => {
  const token = await generateJWT(account.id, "365d", { pid: profile.id, sid: sid ?? null });
  res.cookie(auth.PROFILE_COOKIE, token, { ...auth.cookieOptions(), maxAge: MAX_AGE });
};

// El perfil que se esta usando en esta peticion: el de la cookie si es de esta cuenta y de esta
// sesion; si no, el principal. Si no hay cookie y el principal tiene PIN, no se entra a el sin
// pasar por el selector: `locked` lo indica (los datos personales no se sirven hasta elegir).
const resolve = async (account, token, sid) => {
  const main = account.profile;
  const fallback = { profile: main, locked: Boolean(main?.hasPin) };

  if (!token) return fallback;

  try {
    const { id, pid, sid: owner } = verifyJWT(token);

    if (id !== account.id || (owner && sid && owner !== sid)) return fallback;
    if (main && pid === main.id) return { profile: main, locked: false };

    const profile = await Profile.Profiles.findOne({ where: { id: pid, accountId: account.id } });

    return profile ? { profile, locked: false } : fallback;
  } catch {
    return fallback;
  }
};

module.exports = { PIN, MAX_TRIES, hashPin, verify, select, resolve };
