import { test } from "node:test";
import assert from "node:assert/strict";
import { pickNew, subjectFor, bodyFor, sendEmail } from "../email-new-trailers.mjs";

const now = new Date("2026-11-30T12:00:00Z");
const t = (id, extra = {}) => ({ id, title: `${id} - Official Trailer`, publishedAt: "2026-11-29T10:00:00Z", views: 100, ...extra });

test("pickNew skips handled, old and same-film trailers", () => {
  const feed = [
    t("a", { movieSlug: "doom", movieTitle: "Doomsday", views: 50 }),
    t("b", { movieSlug: "doom", movieTitle: "Doomsday", views: 900 }),
    t("c", { movieSlug: "dune", movieTitle: "Dune" }),
    t("d", { publishedAt: "2026-11-01T00:00:00Z" }),
  ];
  const out = pickNew(feed, { c: "2026-11-29T00:00:00Z" }, { now });
  assert.deepEqual(out.map((x) => x.id), ["b"]);
});

test("subjectFor names one or several films", () => {
  assert.equal(subjectFor([t("x", { movieTitle: "Dune", title: "Dune | Teaser" })]), "New trailer: Dune (Teaser)");
  assert.equal(subjectFor([t("x", { movieTitle: "A" }), t("y", { movieTitle: "B" })]), "2 new movie trailers: A and B");
  const five = ["A", "B", "C", "D", "E"].map((m) => t(m, { movieTitle: m }));
  assert.equal(subjectFor(five), "5 new movie trailers: A, B, C and 2 more");
});

test("bodyFor links title pages with UTM tags", () => {
  const body = bodyFor([t("x", { movieTitle: "Dune", pagePath: "movies/dune/", summary: "Sand.", releaseDate: "2026-12-18", thumbnail: "https://i.ytimg.com/x.jpg" })], { siteUrl: "https://trailerfeed.io", now });
  assert.match(body, /\(https:\/\/trailerfeed\.io\/movies\/dune\/\?utm_source=newsletter&utm_medium=email&utm_campaign=new-trailers-2026-11-30\)/);
  assert.match(body, /Sand\./);
  assert.match(body, /Coming December 18, 2026/);
});

test("sendEmail posts to Buttondown and surfaces errors", async () => {
  let seen;
  const ok = async (url, opts) => { seen = { url, opts }; return { ok: true, json: async () => ({ id: "e1" }) }; };
  await sendEmail({ apiKey: "k", subject: "S", body: "B", fetchImpl: ok });
  assert.equal(seen.url, "https://api.buttondown.com/v1/emails");
  assert.equal(seen.opts.headers.Authorization, "Token k");
  assert.equal(JSON.parse(seen.opts.body).status, "about_to_send");
  const bad = async () => ({ ok: false, status: 400, text: async () => "nope" });
  await assert.rejects(sendEmail({ apiKey: "k", subject: "S", body: "B", fetchImpl: bad }), /400/);
});

test("game trailers in the movie feed are never emailed", async () => {
  const { pickNew } = await import("../email-new-trailers.mjs");
  const { gameKeys } = await import("../fetch-trailers.mjs");
  const now = new Date("2026-12-04T01:20:00Z");
  const games = gameKeys([{ title: "Marvel's Iron Man - Official Reveal Trailer" }]);
  const feed = [
    { id: "a", title: "Marvel’s Iron Man | Official Reveal Trailer", channelTitle: "Marvel Entertainment", publishedAt: "2026-12-03T16:00:13Z", views: 8e6 },
    { id: "b", title: "River | Official Trailer 2", channelTitle: "Universal Pictures", publishedAt: "2026-12-03T15:00:00Z", views: 1e6, tmdbId: 1 },
    { id: "c", title: "Phantom Blade Zero - Official Launch Trailer", channelTitle: "IGN", publishedAt: "2026-12-03T15:00:00Z", views: 1e6, descriptionSummary: "Check out action-packed gameplay." },
  ];
  assert.deepEqual(pickNew(feed, {}, { now, games }).map((t) => t.id), ["b"]);
});
