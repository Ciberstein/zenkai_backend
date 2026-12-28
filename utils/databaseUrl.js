// Separa una URL de Postgres en sus partes (null si no lo es). Por defecto con TLS; ?sslmode=disable lo quita.
const parseDatabaseUrl = (text) => {
  try {
    const url = new URL(text);
    if (!/^postgres(ql)?:$/.test(url.protocol)) return null;

    return {
      host: url.hostname,
      port: Number(url.port) || 5432,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.replace(/^\//, "")),
      ssl: url.searchParams.get("sslmode") !== "disable",
    };
  } catch {
    return null;
  }
};

module.exports = parseDatabaseUrl;
