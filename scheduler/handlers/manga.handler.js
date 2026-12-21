const Manga = require("../../models/manga.models");
const mal = require("../../services/modules/mal.service");
const service = require("../../services/modules/manga.service");

// Cada handler devuelve `{ processed, message }` y deja que el error suba al ejecutor del scheduler.

const refresh = async () => {
  const processed = await service.refresh();
  return { processed, message: `${processed} manga (populares y mejor valorados)` };
};

// Ranking completo: con 500 entradas por peticion son unos minutos para todo el catalogo.
const fullSync = async () => {
  const result = await service.sync();
  return { processed: result.processed, message: `${result.processed} manga${result.failed ? ` · ${result.failed} páginas omitidas` : ''}` };
};

// Catalogo vacio y MAL configurado: toca la sincronizacion inicial.
const empty = async () => mal.configured() && (await Manga.Manga.count()) === 0;

module.exports = { refresh, fullSync, empty };
