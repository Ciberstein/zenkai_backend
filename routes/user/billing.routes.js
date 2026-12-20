const express = require("express");

const controllers = {
  billing: require("../../controllers/user/billing.controllers"),
};

const router = express.Router();

router.post("/checkout", controllers.billing.checkout);
router.post("/portal", controllers.billing.portal);
router.get("/overview", controllers.billing.overview);
router.post("/cancel", controllers.billing.cancel);
router.post("/resume", controllers.billing.resume);

module.exports = router;
