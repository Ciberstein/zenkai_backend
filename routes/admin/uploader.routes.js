const express = require("express");

const controllers = {
  uploader: require("../../controllers/admin/uploader.controllers"),
};

const router = express.Router();

// Moderador o superior (lo exige el router de /admin).
router.get("/credentials", controllers.uploader.credentials);

module.exports = router;
