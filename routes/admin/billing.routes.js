const express = require("express");

const controllers = {
  billing: require("../../controllers/admin/billing.controllers"),
};

const router = express.Router();

router.get("/stats", controllers.billing.stats);
router.get("/subscribers", controllers.billing.subscribers);
router.get("/coupons", controllers.billing.coupons);
router.post("/coupons", controllers.billing.createCoupon);
router.delete("/coupons/:id", controllers.billing.deactivateCoupon);

module.exports = router;
