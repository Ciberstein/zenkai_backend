const express = require("express");

// CONTROLLERS
const controllers = {
  accounts: require("../../controllers/admin/accounts.controllers"),
  subscriptions: require("../../controllers/admin/subscriptions.controllers"),
};

// MIDDLEWARES
const middlewares = {
  auth: require("../../middlewares/auth/auth.middlewares"),
  accounts: require("../../middlewares/admin/accounts.middlewares"),
};

const router = express.Router();

router.get("/",
  controllers.accounts.accounts,
);

router.get("/roles",
  controllers.accounts.roles,
);

router.get("/:id/library",
  middlewares.accounts.account,
  controllers.accounts.library,
);

router.get("/:id/subscription",
  middlewares.accounts.account,
  controllers.subscriptions.get,
);

router.put("/:id/subscription",
  middlewares.accounts.account,
  controllers.subscriptions.grant,
);

router.delete("/:id/subscription",
  middlewares.accounts.account,
  controllers.subscriptions.revoke,
);

router.get("/:id",
  middlewares.accounts.account,
  controllers.accounts.account,
);

router.patch("/:id",
  middlewares.accounts.account,
  middlewares.accounts.update,
  controllers.accounts.update,
);

module.exports = router;
