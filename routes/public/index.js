const express = require("express");

// ROUTES
const routes = {
  app: require("./app.routes"),
  anime: require("./anime.routes"),
  manga: require("./manga.routes"),
  catalog: require("./catalog.routes"),
  demo: require("./demo.routes"),
  plans: require("./plans.routes"),
};

const router = express.Router();

router.use("/app", routes.app);
router.use("/anime", routes.anime);
router.use("/manga", routes.manga);
router.use("/catalog", routes.catalog);
router.use("/demo", routes.demo);
router.use("/plans", routes.plans);

module.exports = router;
