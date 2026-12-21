const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

// Load Sequelize metadata only. All persistence calls below run in memory.
process.env.DB_DIALECT = "postgres";
const { History } = require("../models/library.models");
const { Config } = require("../models/app.models");
const controller = require("../controllers/user/history.controllers");
const router = require("../routes/user/history.routes");

let rows;
const row = (id, animeId, accountId = 1, completed = false) => ({
  id, accountId, profileId: accountId, animeId, episodeId: id, completed, progress: 25, duration: 100,
  updatedAt: id, hiddenFromResume: false,
});
const matching = where => rows.filter(item =>
  Object.entries(where).every(([key, value]) => item[key] === value));

beforeEach(t => {
  rows = [row(1, 10), row(2, 20), row(3, 10), row(4, 10, 2), row(5, 10, 1, true)];
  t.mock.method(Config, "findOne", async () => null);
  t.mock.method(History, "findAll", async ({ where }) =>
    matching(where).sort((a, b) => b.updatedAt - a.updatedAt));
  t.mock.method(History, "update", async (values, { where, silent }) => {
    assert.equal(silent, true, "hiding must not count as watching");
    const selected = matching(where);
    selected.forEach(item => Object.assign(item, values));
    return [selected.length];
  });
  t.mock.method(History, "findOrCreate", async ({ where, defaults }) => {
    const existing = matching(where)[0];
    if (existing) return [{ ...existing, update: async values => Object.assign(existing, values, { updatedAt: 99 }) }, false];
    const created = { ...row(where.episodeId, defaults.animeId), ...defaults, ...where };
    rows.push(created);
    return [created, true];
  });
});

async function call(handler, request = {}) {
  let result;
  const res = { status() { return this; }, send(data) { result = data; } };
  await handler({ sessionAccount: { id: 1 }, profile: { id: 1 }, query: {}, ...request }, res, err => { if (err) throw err; });
  return result;
}
const hide = async (hidden = true, animeId = "10") => {
  const request = { params: { animeId }, body: { hidden } };
  const route = router.stack.find(layer => layer.route?.path === "/resume/:animeId").route;
  for (const layer of route.stack) await call(layer.handle, request);
};
const ids = async (limit = 12) => (await call(controller.resume, { query: { limit } })).map(r => r.id);
const play = (id, progress, played = true) => call(controller.progress, {
  episode: { id, animeId: 10, duration: 100 }, body: { progress, played },
});

test("PATCH route and default visibility", () => {
  assert.ok(router.stack.some(({ route }) => route?.path === "/resume/:animeId" && route.methods.patch));
  assert.equal(History.build().hiddenFromResume, false);
});

test("hide the whole title before limiting, preserve history, undo and repeat", async () => {
  const original = structuredClone(rows);
  assert.deepEqual(await ids(), [3, 2]);
  await hide();
  await hide();
  assert.deepEqual(await ids(1), [2]);
  assert.deepEqual(rows.filter(r => r.hiddenFromResume).map(r => r.id), [1, 3]);
  await hide(false);
  assert.deepEqual(rows, original);
  assert.deepEqual(await ids(), [3, 2]);
});

test("invalid input and missing account history", async () => {
  for (const id of ["0", "-3", "abc", "1.2", "2147483648"]) {
    await assert.rejects(hide(true, id), { statusCode: 406 });
  }
  for (const flag of ["false", null, 1]) await assert.rejects(hide(flag), { statusCode: 406 });
  rows = [row(4, 10, 2)];
  await assert.rejects(hide(), { statusCode: 404 });
  assert.equal(rows[0].hiddenFromResume, false);
});

test("history still includes hidden and completed episodes for this account", async t => {
  await hide();
  t.mock.method(History, "findAndCountAll", async ({ where }) => ({
    count: matching(where).length, rows: matching(where),
  }));
  const history = await call(controller.history);
  assert.deepEqual(history.data.map(item => item.id), [1, 2, 3, 5]);
  assert.equal(history.pagination.total, 4);
});

test("default limit counts visible titles, not episodes", async () => {
  rows = Array.from({ length: 14 }, (_, i) => row(i + 1, i + 1));
  rows.push(row(15, 14));
  await hide(true, "14");
  assert.deepEqual((await call(controller.resume)).map(r => r.id), [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
});

test("a saved position alone cannot restore a title", async () => {
  await hide();
  await play(3, 25, false);
  await play(3, 25, "true");
  await play(3, 0);
  assert.deepEqual(await ids(), [2]);
});

for (const id of [1, 3, 6]) {
  test("only the played episode returns, then disappears on completion: " + id, async () => {
    await hide();
    await play(id, 32);
    assert.deepEqual(await ids(), [id, 2]);
    await play(id, 85);
    assert.deepEqual(await ids(), [2]);
  });
}
