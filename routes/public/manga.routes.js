const express = require("express");

// CONTROLLERS
const controllers = {
  manga: require("../../controllers/public/manga.controllers"),
};

// MIDDLEWARES
const middlewares = {
  auth: require("../../middlewares/auth/auth.middlewares"),
  manga: require("../../middlewares/public/manga.middlewares"),
};

const router = express.Router();

router.get("/",
  middlewares.auth.optional,
  controllers.manga.search,
);

router.get("/genres",
  controllers.manga.genres,
);

router.get("/:malId",
  middlewares.auth.optional,
  middlewares.manga.manga,
  controllers.manga.manga,
);

router.get("/:malId/chapters",
  middlewares.auth.optional,
  middlewares.manga.manga,
  middlewares.manga.local,
  controllers.manga.chapters,
);

router.get("/:malId/chapters/:number",
  middlewares.auth.optional,
  middlewares.manga.manga,
  middlewares.manga.local,
  middlewares.manga.chapterNumber,
  controllers.manga.chapter,
);

router.get("/:malId/recommendations",
  middlewares.auth.optional,
  middlewares.manga.manga,
  controllers.manga.recommendations,
);

router.get("/:malId/related",
  middlewares.auth.optional,
  middlewares.manga.manga,
  controllers.manga.related,
);

router.get("/:malId/comments",
  middlewares.auth.optional,
  middlewares.manga.manga,
  middlewares.manga.local,
  controllers.manga.comments,
);

module.exports = router;
