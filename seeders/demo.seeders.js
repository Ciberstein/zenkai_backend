const demo = require("../services/modules/demo.service");
const syslog = require("../utils/syslog.util");

// Crea la cuenta de demostracion la primera vez. Despues, el trabajo `demo:reset` del scheduler
// rota su contrasena y la deja como nueva cada DEMO_RESET_HOURS horas.
const demo_seeder = async () => {
  try {
    return await demo.ensure();
  } catch (err) {
    syslog.fail("Demo", err.message);
    return "ERROR";
  }
};

module.exports = { demo_seeder };
