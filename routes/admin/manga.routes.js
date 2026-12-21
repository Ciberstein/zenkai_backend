const express = require("express");

const controllers = { manga: require("../../controllers/admin/manga.controllers") };
const middlewares = { manga: require("../../middlewares/admin/manga.middlewares") };

const router = express.Router();

router.get("/", controllers.manga.list);
router.post("/sync/:malId", controllers.manga.sync);

// Antes de "/:id", que se lo comeria.
router.patch("/chapters/:id", middlewares.manga.chapter, controllers.manga.chapter);

router.get("/:id", middlewares.manga.manga, controllers.manga.show);
router.patch("/:id", middlewares.manga.manga, controllers.manga.update);
router.get("/:id/chapters", middlewares.manga.manga, controllers.manga.chapters);

module.exports = router;
