const express = require("express");

const controllers = {
  comments: require("../../controllers/admin/comments.controllers"),
};

const router = express.Router();

// Moderacion de comentarios: moderador y administrador (el filtro de autoridad es el de /admin).
router.get("/", controllers.comments.list);
// Comentarios de manga (antes de "/:id").
router.get("/manga", controllers.comments.listManga);
router.patch("/manga/:id", controllers.comments.updateManga);
router.delete("/manga/:id", controllers.comments.removeManga);
router.patch("/:id", controllers.comments.update);
router.delete("/:id", controllers.comments.remove);

module.exports = router;
