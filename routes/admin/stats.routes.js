const express = require("express");
const ROLES = require("../../utils/roles");

const controllers = {
  stats: require("../../controllers/admin/stats.controllers"),
};

const { restrictTo } = require("../../middlewares/auth/auth.middlewares");

const router = express.Router();

// Disponibilidad del catalogo: la ve tambien el moderador, que es quien lo gestiona.
router.get("/catalog", controllers.stats.catalog);

// Registros y visualizaciones de usuarios: solo el administrador.
router.get("/activity", restrictTo(ROLES.ADMIN), controllers.stats.activity);

module.exports = router;
