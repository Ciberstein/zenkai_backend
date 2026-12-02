const Anime = require("../../models/anime.models");
const hls = require("../../utils/hls.util");

// Manifiesto maestro de un episodio con otro audio como predeterminado, para Google Cast.
//
// El receptor por defecto de Chromecast no deja cambiar de audio desde el telefono o el PC, asi que
// para "cambiar de audio" se le vuelve a dar el mismo video con otro manifiesto: el mismo master.m3u8
// del bucket, con la pista elegida marcada como DEFAULT. Las rutas relativas del manifiesto
// (variantes y audios) se hacen absolutas hacia el CDN, porque la TV pide este archivo a la API.

const ABSOLUTE = /^https?:\/\//i;

const absolute = (master, base) => master
  .split(/\r?\n/)
  .map((line) => {
    if (!line) return line;
    if (line.startsWith("#")) return line.replace(/URI="([^"]*)"/g, (all, uri) => (ABSOLUTE.test(uri) ? all : `URI="${base}${uri}"`));
    return ABSOLUTE.test(line) ? line : `${base}${line}`;
  })
  .join("\n");

// GET /cast/:episodeId/master.m3u8?audio=<carpeta del audio>
exports.master = async (req, res) => {
  try {
    const source = await Anime.Source.findOne({ where: { episodeId: Number(req.params.episodeId), type: "hls" } });

    if (!source || !source.url.endsWith("/master.m3u8")) return res.status(404).send("Not found");

    const upstream = await fetch(source.url);
    if (!upstream.ok) return res.status(502).send("Manifest unavailable");

    let master = await upstream.text();

    const dir = String(req.query.audio ?? "");

    if (dir) {
      if (!hls.audioTracks(master).some((track) => track.dir === dir)) return res.status(404).send("Unknown audio");
      master = hls.withDefaultAudio(master, dir);
    }

    res.set({
      "Content-Type": "application/vnd.apple.mpegurl",
      "Cache-Control": "public, max-age=60",
      "Cross-Origin-Resource-Policy": "cross-origin",
    });

    return res.status(200).send(absolute(master, source.url.slice(0, source.url.lastIndexOf("/") + 1)));
  } catch (err) {
    return res.status(500).send("Error");
  }
};
