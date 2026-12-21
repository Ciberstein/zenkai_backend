const express = require("express");

// ROUTES
const routes = {
  account: require("./account.routes"),
  profile: require("./profile.routes"),
  profiles: require("./profiles.routes"),
  library: require("./library.routes"),
  history: require("./history.routes"),
  manga: require("./manga.routes"),
  billing: require("./billing.routes"),
};

// MIDDLEWARES
const middlewares = {
  auth: require("../../middlewares/auth/auth.middlewares"),
};

const router = express.Router();

// Every /me endpoint requires a session, so the gate lives here instead of
// being repeated on each child router.
router.use(middlewares.auth.protect);

// Cuenta y perfiles se pueden usar sin haber elegido perfil: es justo lo que hace falta para elegirlo.
// Los perfiles infantiles no entran a la cuenta (seguridad, contrasena) ni a la facturacion.
router.use("/account", middlewares.auth.notKidsExceptRead, routes.account);
router.use("/profiles", routes.profiles);

// Lo personal de cada perfil pide haber elegido uno si el principal esta protegido con PIN.
router.use(middlewares.auth.requireProfile);

router.use("/profile", routes.profile);
router.use("/library", routes.library);
router.use("/history", routes.history);
router.use("/manga", routes.manga);
router.use("/billing", middlewares.auth.notKids, routes.billing);

module.exports = router;
