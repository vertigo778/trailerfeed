import { test } from "node:test";
import assert from "node:assert/strict";
import { startRefresh } from "../../worker/index.js";

test("startRefresh asks GitHub to run the update workflow on main", async () => {
  let seen;
  await startRefresh({ GITHUB_TOKEN: "t" }, async (url, opts) => { seen = { url, opts }; return { status: 204 }; });
  assert.equal(seen.url, "https://api.github.com/repos/vertigo778/trailerfeed/actions/workflows/update-trailers.yml/dispatches");
  assert.equal(seen.opts.headers.Authorization, "Bearer t");
  assert.deepEqual(JSON.parse(seen.opts.body), { ref: "main" });
});

test("startRefresh fails loudly without a token or on a GitHub error", async () => {
  await assert.rejects(startRefresh({}, async () => ({ status: 204 })), /GITHUB_TOKEN/);
  await assert.rejects(startRefresh({ GITHUB_TOKEN: "t" }, async () => ({ status: 403, text: async () => "denied" })), /403/);
});
