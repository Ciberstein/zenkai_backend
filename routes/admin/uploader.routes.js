const express = require("express");
const ROLES = require("../../utils/roles");
const { restrictTo } = require("../../middlewares/auth/auth.middlewares");

const controllers = {
  uploader: require("../../controllers/admin/uploader.controllers"),
};

const c = controllers.uploader;
const router = express.Router();

// Todo es para moderador o superior (lo exige el router de /admin).
router.get("/credentials", c.credentials);
router.get("/ping", c.ping);

// Anime
router.get("/anime/search", c.searchAnime);
router.get("/anime/catalog", c.catalog);
router.get("/anime/:malId", c.animeDetail);
router.get("/anime/:malId/episodes", c.animeEpisodes);
router.get("/anime/:malId/hls", c.hlsSources);
router.get("/anime/:malId/episodes/:number/playback", c.playback);

// Estadisticas y pendientes. La actividad de los usuarios es solo del administrador, como en el panel.
router.get("/stats/activity", restrictTo(ROLES.ADMIN), c.activity);
router.get("/stats/catalog", c.catalogStats);
router.get("/stats/pending", c.pending);
router.get("/stats/pending-finished", c.pendingFinished);
router.get("/titles", c.titles);

// Manga
router.get("/manga/search", c.searchManga);
router.get("/manga/pending", c.pendingManga);
router.get("/manga/catalog", c.catalogManga);
router.get("/manga/:malId", c.mangaDetail);
router.get("/manga/:malId/chapters", c.mangaChapters);
router.get("/manga/:malId/chapters/:number/pages", c.mangaPages);

// Escrituras (publicar, gestionar, sincronizar): una operacion con nombre de services/uploader/writes.js.
router.post("/ops/:name", c.op);

module.exports = router;
