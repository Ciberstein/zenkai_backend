const crypto = require("crypto");
const jwt = require("jsonwebtoken");

// `extra` va en el payload tal cual: el token de acceso lleva ahi `sid`, la sesion a la que pertenece.
const generateJWT = (id, expiresIn = process.env.JWT_EXPIRE_IN, extra = {}) => {
  return new Promise((resolve, reject) => {
    const payload = { id, ...extra };

    jwt.sign(
      payload,
      process.env.JWT_SECRET_SEED,
      { expiresIn },
      (err, token) => {
        if (err) {
          console.log(err);
          reject(err);
        }
        resolve(token);
      }
    );
  });
};

// `jti` unico: dos inicios de sesion en el mismo segundo darian el mismo texto, y el token de refresco
// identifica la sesion en la tabla (cerrar una no puede tocar la otra).
const generateRefreshJWT = (id) =>
  generateJWT(id, process.env.JWT_REFRESH_EXPIRE_IN, { jti: crypto.randomUUID() });

const verifyJWT = (token) => jwt.verify(token, process.env.JWT_SECRET_SEED);

module.exports = { generateJWT, generateRefreshJWT, verifyJWT };
