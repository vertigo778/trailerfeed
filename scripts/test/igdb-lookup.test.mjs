import { test } from "node:test";
import assert from "node:assert/strict";
import { candidates, pickGame, lookupAll } from "../igdb-lookup.mjs";

test("candidates tries the full name, then the part before a dash or bar", () => {
  assert.deepEqual(candidates("Gothic 3 Classic - Release"), ["Gothic 3 Classic - Release", "Gothic 3 Classic"]);
  assert.deepEqual(candidates("Fortnite Treasure Hunters | Week 4"), ["Fortnite Treasure Hunters | Week 4", "Fortnite Treasure Hunters"]);
  assert.deepEqual(candidates("Marvel Rivals"), ["Marvel Rivals"]);
});

test("pickGame takes only exact names, preferring the main game", () => {
  const res = [
    { name: "Hollow Knight: Silksong - Sea of Sorrow", slug: "hollow-knight-silksong-sea-of-sorrow" },
    { name: "Hollow Knight Silksong", slug: "hollow-knight-silksong--2", total_rating_count: 0, version_parent: 9 },
    { name: "Hollow Knight: Silksong", slug: "hollow-knight-silksong", total_rating_count: 300 },
  ];
  assert.equal(pickGame(res, "Hollow Knight: Silksong").slug, "hollow-knight-silksong");
  assert.equal(pickGame(res, "Hollow Knight"), null);
});

test("lookupAll caches matches, rechecks misses after a week, and falls back to the short name", async () => {
  const asked = [];
  const fetchFn = async (url, { body }) => {
    const q = /search "(.*)"/.exec(body)[1];
    asked.push(q);
    const db = { "Gothic 3 Classic": [{ name: "Gothic 3 Classic", slug: "gothic-3-classic" }] };
    return { ok: true, json: async () => db[q] || [] };
  };
  const now = new Date("2026-12-05T00:00:00Z");
  const cache = { "known game": { slug: "known-game", checked: "2026-01-01" }, "recent miss": { slug: "", checked: "2026-12-01" }, "old miss": { slug: "", checked: "2026-11-01" } };
  await lookupAll(["Known Game", "Recent Miss", "Old Miss", "Gothic 3 Classic - Release"], cache, { clientId: "x", token: "y", fetchFn, now, wait: 0 });
  assert.deepEqual(asked, ["Old Miss", "Gothic 3 Classic - Release", "Gothic 3 Classic"]);
  assert.equal(cache["gothic 3 classic release"].slug, "gothic-3-classic");
  assert.deepEqual(cache["old miss"], { slug: "", checked: "2026-12-05" });
});
