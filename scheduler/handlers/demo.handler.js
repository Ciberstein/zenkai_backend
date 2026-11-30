const demo = require("../../services/modules/demo.service");

// Contrasena nueva y cuenta de cero. Las sesiones abiertas se cierran: su token de refresco
// desaparece de la base, asi que no pueden renovarse.
const reset = async () => {
  await demo.rebuild();
  return { processed: 1, message: "Contraseña nueva y cuenta restablecida" };
};

module.exports = { reset };
