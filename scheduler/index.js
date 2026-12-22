const cron = require("node-cron");
const { Op } = require("sequelize");
const Anime = require("../models/anime.models");
const redis = require("../services/modules/redis.service");
const catalog = require("./handlers/catalog.handler");
const demo = require("./handlers/demo.handler");
const library = require("./handlers/library.handler");
const manga = require("./handlers/manga.handler");
const billing = require("./handlers/billing.handler");
const demoService = require("../services/modules/demo.service");
const syslog = require("../utils/syslog.util");

// ─── Trabajos ─────────────────────────────────────────────────────────────────
//
// `schedule` es el texto que ve el panel; `expression` es el cron real (UTC).
// `lock` agrupa trabajos que no pueden correr a la vez: la continuacion horaria
// del backfill y la resincronizacion semanal recorren el mismo catalogo y
// pisarian el mismo cursor. `when` evita registrar ejecuciones vacias.
const JOBS = [
  {
    name: 'catalog:refresh',
    label: 'Refresco diario',
    description: 'Puntuaciones, miembros y episodios de lo que está en emisión, de los próximos estrenos y de lo más popular.',
    schedule: 'Todos los días · 05:00 UTC',
    expression: '0 5 * * *',
    handler: catalog.refresh,
    ttl: 1800,
  },
  {
    name: 'catalog:airing-episodes',
    label: 'Episodios nuevos',
    description: 'Busca los capítulos recién emitidos de las series en emisión, empezando por las que más tiempo llevan sin revisarse.',
    schedule: 'Cada 6 horas',
    expression: '15 */6 * * *',
    handler: catalog.airingEpisodes,
    ttl: 3600,
  },
  {
    name: 'catalog:full-sync',
    label: 'Resincronización completa',
    description: 'Recorre el catálogo entero para actualizar estados, puntuaciones y estrenos de todos los títulos. No pisa lo que editas en el panel.',
    schedule: 'Domingos · 03:00 UTC',
    expression: '0 3 * * 0',
    handler: catalog.fullSync,
    lock: 'catalog:backfill',
    ttl: 3600,
  },
  {
    name: 'catalog:backfill',
    label: 'Continuar barrido',
    description: 'Retoma el barrido del catálogo si quedó a medias. Solo actúa cuando hay algo pendiente.',
    schedule: 'Cada hora',
    expression: '0 * * * *',
    handler: catalog.resume,
    when: catalog.resumePending,
    lock: 'catalog:backfill',
    ttl: 3600,
  },
  {
    name: 'catalog:episodes',
    label: 'Listas de episodios',
    description: 'Trae la lista de episodios (número, título, fecha) de todos los títulos que todavía no la tienen, de más a menos populares. Solo actúa cuando hay algo pendiente.',
    schedule: 'Cada hora, minuto 30',
    expression: '30 * * * *',
    handler: catalog.episodes,
    when: catalog.episodesPending,
    ttl: 7200,
  },
  {
    name: 'manga:refresh',
    label: 'Refresco de manga',
    description: 'Puntuaciones y miembros de los manga más populares y mejor valorados de MyAnimeList.',
    schedule: 'Todos los días · 05:30 UTC',
    expression: '30 5 * * *',
    handler: manga.refresh,
    ttl: 1800,
  },
  {
    name: 'manga:full-sync',
    label: 'Catálogo de manga completo',
    description: 'Recorre el ranking completo de manga de MyAnimeList para añadir obras nuevas y actualizar estados y puntuaciones. No pisa lo que editas en el panel.',
    schedule: 'Domingos · 04:00 UTC',
    expression: '0 4 * * 0',
    handler: manga.fullSync,
    ttl: 3600,
  },
  {
    name: 'library:idle',
    label: 'Listas inactivas',
    description: 'Pasa a "En pausa" los animes y manga en "Viendo"/"Leyendo" sin actividad durante el plazo de pausa y a "Abandonado" los que llevan el plazo de abandono sin tocarse (días editables en Ajustes: list_pause_days / list_drop_days).',
    schedule: 'Todos los días · 06:00 UTC',
    expression: '0 6 * * *',
    handler: library.idle,
    ttl: 600,
  },
  {
    name: 'library:notify',
    label: 'Avisos de disponibilidad',
    description: 'Avisa por correo a quien agregó a su lista un título sin episodios cuando ya tiene todos sus episodios disponibles. Solo actúa cuando hay avisos pendientes.',
    schedule: 'Cada hora, minuto 45',
    expression: '45 * * * *',
    handler: library.notify,
    when: library.pending,
    ttl: 900,
  },
  {
    name: 'billing:expire',
    label: 'Suscripciones vencidas',
    description: 'Caduca los planes concedidos a mano cuyo plazo terminó y los avisa por correo; para los de Stripe, vuelve a leer su estado en Stripe por si se perdió un aviso. Solo actúa cuando hay algo vencido.',
    schedule: 'Cada hora, minuto 10',
    expression: '10 * * * *',
    handler: billing.expire,
    when: billing.pending,
    ttl: 600,
  },
  // Corre cada hora y solo actua cuando toca: asi el intervalo es cualquier numero de horas y,
  // tras un apagon, se pone al dia en la siguiente hora en vez de esperar al proximo ciclo.
  {
    name: 'demo:reset',
    label: 'Cuenta demo',
    description: 'Cambia la contraseña de la cuenta de demostración que se muestra en el login y la deja como nueva: sin biblioteca, historial ni preferencias.',
    schedule: `Cada ${demoService.HOURS} h`,
    expression: '0 * * * *',
    handler: demo.reset,
    when: demoService.due,
    ttl: 600,
  },
];

// El estado de cada trabajo se guarda en `anime_sync_state` con este prefijo
// para no chocar con las filas del propio backfill (`catalog:backfill:mal`).
const KEY = (name) => `job:${name}`;

const find = (name) => JOBS.find((job) => job.name === name);
const lockOf = (job) => job.lock ?? job.name;

const tasks = new Map();   // name -> tarea de node-cron (para la proxima ejecucion)
const active = new Map();  // name -> Date de inicio, solo de este proceso

// Dos trabajos con el mismo bloqueo no pueden estar activos a la vez.
const busy = (job) =>
  [...active.keys()].some((name) => lockOf(find(name)) === lockOf(job));

// ─── Ejecucion ────────────────────────────────────────────────────────────────

const execute = async (job, trigger) => {
  const token = await redis.acquire(lockOf(job), job.ttl);

  // Otro proceso ya lo esta ejecutando.
  if (!token) {
    active.delete(job.name);
    syslog.info('SCHEDULER', `${job.name} omitido: lo ejecuta otra instancia`);
    return;
  }

  let row = null;

  try {
    // Solo los trabajos automaticos consultan `when`: si alguien pulsa
    // "Ejecutar ahora", se ejecuta aunque no haya nada pendiente.
    if (trigger === 'cron' && job.when && !(await job.when())) return;

    row = await track(job.name);
    await row.update({ status: 'running', startedAt: new Date(), finishedAt: null, message: null });

    const result = await job.handler();

    await row.update({
      status: 'done',
      processed: result?.processed ?? 0,
      message: result?.message ?? null,
      finishedAt: new Date(),
    });

    syslog.success('SCHEDULER', `${job.name} · ${result?.message ?? 'ok'}`);
  } catch (err) {
    syslog.fail('Scheduler', `${job.name}: ${err.message}`);
    await row?.update({ status: 'error', message: err.message, finishedAt: new Date() }).catch(() => {});
  } finally {
    active.delete(job.name);
    await redis.release(lockOf(job), token);
  }
};

const track = async (name) => {
  const [row] = await Anime.SyncState.findOrCreate({ where: { job: KEY(name) }, defaults: { cursor: 1 } });
  return row;
};

// Arranca un trabajo sin esperar a que termine. Las comprobaciones y el alta en
// `active` ocurren antes del primer `await`, asi que dos llamadas seguidas no
// pueden colarse las dos.
const start = (name, { trigger = 'cron' } = {}) => {
  const job = find(name);

  if (!job) return { status: 'unknown' };
  if (active.has(name) || busy(job)) return { status: 'busy' };

  active.set(name, new Date());
  execute(job, trigger).catch((err) => syslog.fail("Scheduler", `${job.name}: ${err.message}`));

  return { status: 'started' };
};

// ─── Consulta (panel de admin) ────────────────────────────────────────────────

const list = async () => {
  const rows = await Anime.SyncState.findAll({
    where: { job: { [Op.in]: JOBS.map((job) => KEY(job.name)) } },
  });

  return JOBS.map((job) => {
    const row = rows.find((item) => item.job === KEY(job.name));
    // "En curso" tambien si lo dice la base: con varias instancias, el trabajo
    // puede estar corriendo en otro proceso y `active` solo conoce el propio.
    const running = active.has(job.name) || row?.status === 'running';

    return {
      name: job.name,
      label: job.label,
      description: job.description,
      schedule: job.schedule,
      running,
      status: running ? 'running' : (row?.status ?? 'idle'),
      startedAt: active.get(job.name) ?? row?.startedAt ?? null,
      finishedAt: running ? null : (row?.finishedAt ?? null),
      processed: row?.processed ?? 0,
      message: running ? null : (row?.message ?? null),
      nextRun: tasks.get(job.name)?.getNextRun?.() ?? null,
    };
  });
};

// ─── Arranque ─────────────────────────────────────────────────────────────────

const init = async () => {
  // Una ejecucion que quedo "en curso" cuando el proceso murio ya no esta
  // corriendo: se marca como interrumpida para no mostrarla girando para siempre.
  // Salvo que otra instancia tenga el bloqueo: ahi sigue corriendo de verdad.
  for (const job of JOBS) {
    if (await redis.isLocked(lockOf(job))) continue;

    await Anime.SyncState.update(
      { status: 'error', message: 'Interrumpido por un reinicio del servidor', finishedAt: new Date() },
      { where: { job: KEY(job.name), status: 'running' } },
    );
  }

  for (const job of JOBS) {
    tasks.set(
      job.name,
      cron.schedule(job.expression, () => start(job.name, { trigger: 'cron' }), { timezone: 'UTC' }),
    );
  }

  syslog.ok('SCHEDULER STATUS', `${JOBS.length} JOBS SCHEDULED`);

  await bootstrap();
};

// Con la base vacia (primer despliegue) o con el barrido a medias, lanza el
// catalogo completo al arrancar en vez de esperar al cron del domingo. Si el
// barrido ya termino no hace nada, asi que un redeploy no vuelve a pedir 30.000
// titulos a MyAnimeList. `SYNC_ON_BOOT=false` lo desactiva.
const bootstrap = async () => {
  if (process.env.SYNC_ON_BOOT === 'false') return;

  try {
    if (await manga.empty()) {
      const { status } = start('manga:full-sync', { trigger: 'boot' });
      syslog.info('SCHEDULER', `Catálogo de manga vacío: sincronización inicial ${status === 'started' ? 'lanzada' : 'ya en curso'}`);
    }

    if (!(await catalog.resumePending())) return;

    const { status } = start('catalog:full-sync', { trigger: 'boot' });
    syslog.info('SCHEDULER', `Catálogo pendiente: sincronización inicial ${status === 'started' ? 'lanzada' : 'ya en curso'}`);
  } catch (err) {
    syslog.fail('Scheduler', `sincronización inicial: ${err.message}`);
  }
};

module.exports = { init, start, list, JOBS };
