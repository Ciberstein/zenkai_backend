const express = require("express");

const controllers = {
  demo: require("../../controllers/public/demo.controllers"),
};

const router = express.Router();

router.get("/", controllers.demo.credentials);

module.exports = router;
