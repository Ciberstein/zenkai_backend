const express = require("express");

const controllers = {
  plans: require("../../controllers/admin/plans.controllers"),
};

const router = express.Router();

router.get("/", controllers.plans.plans);
router.put("/:code", controllers.plans.update);

module.exports = router;
