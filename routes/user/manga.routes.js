const express = require("express");

// CONTROLLERS
const controllers = {
  manga: require("../../controllers/user/manga.controllers"),
};

// MIDDLEWARES
const middlewares = {
  manga: require("../../middlewares/user/manga.middlewares"),
};

const router = express.Router();

router.get("/ids", controllers.manga.ids);

router.get("/state/:malId",
  middlewares.manga.manga,
  controllers.manga.state,
);

router.get("/list", controllers.manga.list);

router.post("/list/:malId",
  middlewares.manga.manga,
  middlewares.manga.status,
  controllers.manga.track,
);

router.delete("/list/:malId",
  middlewares.manga.manga,
  controllers.manga.untrack,
);

router.get("/favorites", controllers.manga.favorites);

router.post("/favorites/:malId",
  middlewares.manga.manga,
  controllers.manga.favorite,
);

router.delete("/favorites/:malId",
  middlewares.manga.manga,
  controllers.manga.unfavorite,
);

router.post("/ratings/:malId",
  middlewares.manga.manga,
  middlewares.manga.score,
  controllers.manga.rate,
);

router.post("/comments/:malId",
  middlewares.manga.manga,
  middlewares.manga.comment,
  controllers.manga.comment,
);

router.delete("/comments/:id", controllers.manga.uncomment);

router.get("/history", controllers.manga.history);

router.get("/history/resume", controllers.manga.resume);

router.patch("/history/resume/:mangaId",
  middlewares.manga.resumeVisibility,
  controllers.manga.setResumeHidden,
);

router.post("/history/progress",
  middlewares.manga.manga,
  middlewares.manga.progress,
  controllers.manga.progress,
);

router.delete("/history/:id", controllers.manga.removeHistory);

router.delete("/history", controllers.manga.clearHistory);

module.exports = router;
