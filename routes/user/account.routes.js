const express = require("express");
const rateLimit = require("express-rate-limit");

// CONTROLLERS
const controllers = {
  accounts: require("../../controllers/user/accounts.controllers"),
  security: require("../../controllers/user/security.controllers"),
};

// MIDDLEWARES
const middlewares = {
  accounts: require("../../middlewares/user/accounts.middlewares"),
};

const router = express.Router();

const twoFactorLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `2fa-settings:${req.sessionAccount?.id ?? "anonymous"}`,
  validate: { keyGeneratorIpFallback: false },
  message: { status: "error", message: "Too many requests, try again in a few minutes" },
});

router.get("/",
  controllers.accounts.account,
);

router.patch("/password",
  middlewares.accounts.password,
  controllers.accounts.password,
);

// Sesiones abiertas (una por dispositivo) y dispositivos de confianza.
router.get("/sessions", controllers.security.sessions);
router.delete("/sessions", controllers.security.revokeOthers);
router.delete("/sessions/:id", controllers.security.revokeSession);

router.get("/trusted-devices", controllers.security.trustedDevices);
router.post("/trusted-devices", controllers.security.trustDevice);
router.delete("/trusted-devices/:id", controllers.security.forgetDevice);

// Doble factor con app autenticadora. Se limita por cuenta: frena el adivinado del codigo.
router.post("/2fa/setup", controllers.security.twoFactorSetup);
router.post("/2fa/enable", twoFactorLimiter, controllers.security.twoFactorEnable);
router.post("/2fa/disable", twoFactorLimiter, controllers.security.twoFactorDisable);

module.exports = router;
