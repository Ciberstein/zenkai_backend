const express = require("express");

const controllers = {
  comments: require("../../controllers/admin/comments.controllers"),
};

const router = express.Router();

// Moderacion de comentarios: moderador y administrador (el filtro de autoridad es el de /admin).
router.get("/", controllers.comments.list);
router.patch("/:id", controllers.comments.update);
router.delete("/:id", controllers.comments.remove);

module.exports = router;
