const express = require("express");

const controllers = {
  billing: require("../../controllers/user/billing.controllers"),
};

const router = express.Router();

router.post("/checkout", controllers.billing.checkout);
router.post("/portal", controllers.billing.portal);

module.exports = router;
