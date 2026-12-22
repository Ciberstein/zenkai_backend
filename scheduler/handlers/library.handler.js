const { Op } = require("sequelize");
const Anime = require("../../models/anime.models");
const Accounts = require("../../models/accounts.models");
const Library = require("../../models/library.models");
const Profile = require("../../models/profile.models");
const availability = require("../../services/modules/availability.service");
const mail = require("../../services/modules/mail.service");
const lists = require("../../services/modules/lists.service");
const templates = require("../../utils/mail.templates");

// Titulos que alguien agrego a su lista cuando aun no se podian ver y todavia no se le ha avisado.
// Quien lo dejo (abandonado) no recibe nada.
const pendingWhere = { notifyOnReady: true, notifiedAt: null, status: { [Op.ne]: "dropped" } };

const pending = async () => mail.enabled() && (await Library.Watchlist.count({ where: pendingWhere })) > 0;

// Avisa por correo de los titulos que ya tienen todos sus episodios. Un correo que falla se
// reintenta en la siguiente ronda; uno enviado se marca para no repetirlo.
const notify = async () => {
  if (!mail.enabled()) return { processed: 0, message: "Correo sin configurar" };

  const rows = await Library.Watchlist.findAll({
    where: pendingWhere,
    include: [
      {
        model: Accounts.Account,
        as: "account",
        attributes: ["id", "email", "username", "status"],
      },
      // El aviso lo pidio un perfil: es el que decide si quiere el correo.
      { model: Profile.Profiles, as: "profile", attributes: ["preferences"] },
      { model: Anime.Anime, as: "anime", attributes: ["id", "malId", "title", "titleEnglish"] },
    ],
  });

  const ids = [...new Set(rows.map((row) => row.animeId))];
  const ready = new Set((await availability.stats(ids)).filter((item) => item.complete).map((item) => item.animeId));

  const base = (process.env.FRONTEND_DOMAIN ?? "").replace(/\/$/, "");
  let sent = 0;
  let failed = 0;

  for (const row of rows) {
    if (!ready.has(row.animeId) || !row.account || !row.anime) continue;

    // Una cuenta suspendida o sin verificar no recibe correo, pero tampoco se queda en cola para siempre.
    if (row.account.status !== "active") {
      await row.update({ notifiedAt: new Date() });
      continue;
    }

    // Lo desactivo en Ajustes: se queda pendiente por si lo vuelve a activar.
    if (row.profile?.preferences?.emailAvailable === false) continue;

    const { subject, text, html } = templates.available({
      username: row.account.username,
      title: row.anime.titleEnglish ?? row.anime.title,
      url: `${base}/anime/${row.anime.malId}`,
    });

    const result = await mail.send({ to: row.account.email, subject, text, html });

    if (result.ok) {
      await row.update({ notifiedAt: new Date() });
      sent += 1;
    } else {
      failed += 1;
    }
  }

  return { processed: sent, message: `${sent} avisos enviados${failed ? `, ${failed} fallidos (se reintentan)` : ""}` };
};

// Listas de anime y manga: lo que lleva tiempo sin verse ni leerse pasa a "En pausa" y, mas tarde, a "Abandonado".
const idle = async () => {
  const { paused, dropped, pauseDays, dropDays } = await lists.idle();
  return { processed: paused + dropped, message: `${paused} en pausa (>${pauseDays} d), ${dropped} abandonados (>${dropDays} d)` };
};

module.exports = { notify, pending, idle };
