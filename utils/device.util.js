const { UAParser } = require("ua-parser-js");

// geoip-lite lleva su base de datos dentro del paquete (la IP no sale a ningun tercero). Si no esta
// instalado, las sesiones simplemente no muestran ubicacion.
let geoip = null;
try { geoip = require("geoip-lite"); } catch { /* sin ubicacion */ }

const countries = new Intl.DisplayNames(["es"], { type: "region" });

// "Bogota, Colombia" a partir de la IP. Las IP privadas o desconocidas dan null; la precision es
// aproximada (ciudad), asi que es solo informativo.
const locate = (ip) => {
  const geo = ip && geoip ? geoip.lookup(ip) : null;
  if (!geo?.country) return null;

  const country = countries.of(geo.country);
  return (geo.city ? `${geo.city}, ${country}` : country).slice(0, 120);
};

// Navegador, sistema y tipo de dispositivo a partir del User-Agent y la IP (dato informativo).
const describe = ({ agent = null, ip = null } = {}) => {
  const { browser, os, device } = new UAParser(agent || "").getResult();
  const clean = (ip ?? "").replace(/^::ffff:/, "").slice(0, 64) || null;

  return {
    browser: (browser.name ?? "Navegador").slice(0, 40),
    os: (os.name ?? "Desconocido").slice(0, 40),
    deviceType: device.type === "mobile" || device.type === "tablet" ? device.type : "desktop",
    ip: clean,
    location: locate(clean),
  };
};

module.exports = { describe };
