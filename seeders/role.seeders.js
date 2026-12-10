const { roles } = require("./data/role.data.seeders");
const Accounts = require("../models/accounts.models");

const role_seeder = async () => {
  try {
    // Solo se crean los que faltan: asi un rol nuevo llega a bases ya sembradas.
    const existing = new Set((await Accounts.Role.findAll({ attributes: ["title"] })).map((role) => role.title));
    const missing = roles.filter((role) => !existing.has(role.title));

    if (missing.length) {
      await Accounts.Role.bulkCreate(missing);
      return 'SYNC';
    }
    return 'EXISTING';
  } catch { return 'ERROR'; }
};

module.exports = { role_seeder };
