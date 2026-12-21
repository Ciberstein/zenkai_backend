const express = require("express");

const controllers = {
  plans: require("../../controllers/public/plans.controllers"),
};

const router = express.Router();

router.get("/", controllers.plans.plans);

module.exports = router;
