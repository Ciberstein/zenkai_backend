const express = require("express");

// CONTROLLERS
const controllers = {
  catalog: require("../../controllers/public/catalog.controllers"),
};

// MIDDLEWARES
const middlewares = {
  auth: require("../../middlewares/auth/auth.middlewares"),
  anime: require("../../middlewares/public/anime.middlewares"),
};

const router = express.Router();

router.get("/home",
  middlewares.auth.optional,
  controllers.catalog.home,
);

router.get("/top",
  middlewares.auth.optional,
  controllers.catalog.top,
);

router.get("/genres",
  controllers.catalog.genres,
);

router.get("/schedules",
  middlewares.auth.optional,
  controllers.catalog.schedules,
);

router.get("/seasons/now",
  middlewares.auth.optional,
  controllers.catalog.now,
);

router.get("/seasons/upcoming",
  middlewares.auth.optional,
  controllers.catalog.upcoming,
);

router.get("/seasons/:year/:season",
  middlewares.auth.optional,
  middlewares.anime.season,
  controllers.catalog.season,
);

module.exports = router;
