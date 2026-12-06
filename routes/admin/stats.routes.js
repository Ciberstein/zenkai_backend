const express = require("express");
const ROLES = require("../../utils/roles");

const controllers = {
  stats: require("../../controllers/admin/stats.controllers"),
};

const { restrictTo } = require("../../middlewares/auth/auth.middlewares");

const router = express.Router();

// Todas las estadisticas son solo del administrador.
router.use(restrictTo(ROLES.ADMIN));

router.get("/catalog", controllers.stats.catalog);
router.get("/activity", controllers.stats.activity);

module.exports = router;
