const express = require("express");
const rateLimit = require("express-rate-limit");

// CONTROLLERS
const controllers = {
  profiles: require("../../controllers/user/profiles.controllers"),
  profile: require("../../controllers/user/profile.controllers"),
};

// MIDDLEWARES
const middlewares = {
  auth: require("../../middlewares/auth/auth.middlewares"),
  profiles: require("../../middlewares/user/profiles.middlewares"),
  profile: require("../../middlewares/user/profile.middlewares"),
};

const router = express.Router();

// Frena el adivinado del PIN por cuenta (ademas del limite por perfil del propio servicio).
const pinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `pin:${req.sessionAccount?.id ?? "anonymous"}`,
  validate: { keyGeneratorIpFallback: false },
  message: { status: "error", message: "Too many attempts, try again in a few minutes" },
});

// Verlos y elegir uno lo puede hacer cualquier perfil (hace falta para cambiar de perfil).
router.get("/", controllers.profiles.list);

router.post("/:id/select",
  pinLimiter,
  middlewares.profiles.own,
  controllers.profiles.select,
);

// Crear, editar y eliminar es de la cuenta: un perfil infantil no.
router.use(middlewares.auth.notKids);

router.post("/",
  middlewares.auth.requireProfile,
  middlewares.profiles.create,
  controllers.profiles.create,
);

router.patch("/:id",
  pinLimiter,
  middlewares.auth.requireProfile,
  middlewares.profiles.own,
  middlewares.profiles.update,
  controllers.profiles.update,
);

router.delete("/:id",
  pinLimiter,
  middlewares.auth.requireProfile,
  middlewares.profiles.own,
  controllers.profiles.remove,
);

router.get("/:id/usage",
  middlewares.auth.requireProfile,
  middlewares.profiles.own,
  controllers.profiles.usage,
);

router.post("/:id/avatar",
  middlewares.auth.requireProfile,
  middlewares.profiles.own,
  middlewares.profile.avatar,
  controllers.profile.avatar,
);

router.delete("/:id/avatar",
  middlewares.auth.requireProfile,
  middlewares.profiles.own,
  controllers.profile.removeAvatar,
);

module.exports = router;
