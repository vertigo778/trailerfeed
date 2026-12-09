import { test } from "node:test";
import assert from "node:assert/strict";
import { pickNew, subjectFor, bodyFor, sendEmail, movieKeys, isAnnouncement, recordMovies } from "../email-new-trailers.mjs";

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

test("a film already emailed is skipped when another upload of its trailer arrives", () => {
  // Dec 9 01:17 UTC: Sony's Spider-Verse trailer and Warner's Godzilla teaser were new video ids,
  // but both films had gone out the day before in other uploads.
  const now = new Date("2026-12-09T01:17:47Z");
  const emailedMovies = recordMovies({}, [
    { tmdbId: 911916, movieSlug: "spider-man-beyond-the-spider-verse" },
    { tmdbId: 1288438, movieSlug: "godzilla-x-kong-supernova" },
  ], { now: new Date("2026-12-08T09:17:40Z") });
  const feed = [
    t("pDFKv81BxFU", { tmdbId: 911916, movieSlug: "spider-man-beyond-the-spider-verse", publishedAt: "2026-12-08T17:00:00Z" }),
    t("7-H5jiGZeTM", { tmdbId: 1288438, movieSlug: "godzilla-x-kong-supernova", publishedAt: "2026-12-08T17:00:00Z" }),
    t("J1rximt1bEQ", { tmdbId: 1442761, movieSlug: "slayground", publishedAt: "2026-12-08T17:00:00Z" }),
  ];
  assert.deepEqual(pickNew(feed, {}, { now, emailedMovies }).map((x) => x.id), ["J1rximt1bEQ"]);
});

test("a film matches by TMDB id or by slug", () => {
  const now = new Date("2026-12-09T00:00:00Z");
  const feed = [t("x", { tmdbId: 7, movieSlug: "renamed", publishedAt: "2026-12-08T00:00:00Z" }), t("y", { movieSlug: "no-tmdb", publishedAt: "2026-12-08T00:00:00Z" })];
  const emailedMovies = { "tmdb:7": "2026-12-01T00:00:00Z", "slug:no-tmdb": "2026-12-01T00:00:00Z" };
  assert.deepEqual(pickNew(feed, {}, { now, emailedMovies }), []);
  assert.deepEqual(movieKeys({ id: "v" }), ["video:v"]);
});

test("a film can go out again once the cooldown has passed", () => {
  const now = new Date("2026-12-09T00:00:00Z");
  const feed = [t("x", { tmdbId: 7, publishedAt: "2026-12-08T00:00:00Z" })];
  const emailedMovies = { "tmdb:7": "2026-11-01T00:00:00Z" };
  assert.deepEqual(pickNew(feed, {}, { now, emailedMovies, cooldownDays: 30 }).map((x) => x.id), ["x"]);
  assert.deepEqual(pickNew(feed, {}, { now, emailedMovies, cooldownDays: 60 }), []);
});

test("one film counts once per email even if uploads disagree on slug", () => {
  const feed = [t("a", { tmdbId: 5, movieSlug: "doom", views: 10 }), t("b", { tmdbId: 5, movieSlug: "avengers-doom", views: 20 })];
  assert.deepEqual(pickNew(feed, {}, { now }).map((x) => x.id), ["b"]);
});

test("'trailer tomorrow' announcement clips are not emailed", () => {
  assert.ok(isAnnouncement({ title: '"Godzilla x Kong: Supernova | Teaser Trailer Tomorrow "' }));
  assert.ok(isAnnouncement({ title: "Sonic the Hedgehog 4 | Trailer Tomorrow (2027 movie)" }));
  assert.ok(!isAnnouncement({ title: "Godzilla x Kong: Supernova | Official Teaser Trailer" }));
  const feed = [t("x", { title: "Sonic the Hedgehog 4 | Trailer Tomorrow", movieSlug: "sonic" })];
  assert.deepEqual(pickNew(feed, {}, { now }), []);
});

test("recordMovies stamps every key and forgets old films", () => {
  const out = recordMovies({ "tmdb:1": "2026-01-01T00:00:00Z" }, [{ tmdbId: 2, movieSlug: "two" }], { now, keepDays: 120 });
  assert.deepEqual(out, { "tmdb:2": now.toISOString(), "slug:two": now.toISOString() });
});
