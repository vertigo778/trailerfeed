// Run with: node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { findTrailers, merge, isTrailer, searchWindows } from "../fetch-trailers.mjs";

const now = new Date("2026-11-27T12:00:00Z");
const cfg = { channels: [], searchWindowDays: 7, keepDays: 60, minViews: 100000, maxItems: 120, regionCode: "US", queries: ["official trailer"] };

function mockFetch(searchItems, videoItems) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const body = url.pathname.endsWith("/search") ? { items: searchItems } : { items: videoItems.filter((v) => url.searchParams.get("id").split(",").includes(v.id)) };
    return { ok: true, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}
const s = (id, title, channelTitle = "Studio") => ({ id: { videoId: id }, snippet: { title, channelTitle } });
const v = (id, title, views, publishedAt = "2026-11-26T15:00:00Z", embeddable = true) => ({
  id, snippet: { title, channelTitle: "Studio", publishedAt, thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } } },
  statistics: { viewCount: String(views), likeCount: "10" }, status: { embeddable },
});

test("isTrailer keeps official trailers and drops reactions, games and fan edits", () => {
  assert.ok(isTrailer({ title: "The Hunger Games: Sunrise on the Reaping | Official Trailer", channelTitle: "Lionsgate" }));
  assert.ok(isTrailer({ title: "DUNE: PART THREE – Official Teaser", channelTitle: "Warner Bros." }));
  assert.ok(!isTrailer({ title: "Reacting to the Official Trailer", channelTitle: "x" }));
  assert.ok(!isTrailer({ title: "Fan Made Trailer", channelTitle: "x" }));
  assert.ok(!isTrailer({ title: "Gameplay Trailer | PS5", channelTitle: "x" }));
  assert.ok(!isTrailer({ title: "Behind the scenes", channelTitle: "x" }));
});

test("findTrailers filters by popularity, embeddability and title, and sends the key", async () => {
  const fetchFn = mockFetch(
    [s("a", "Movie A | Official Trailer"), s("b", "Movie B Official Trailer"), s("c", "Trailer REACTION"), s("d", "Movie D | Teaser Trailer")],
    [v("a", "Movie A | Official Trailer", 2_000_000), v("b", "Movie B Official Trailer", 5_000), v("d", "Movie D | Teaser Trailer", 900_000, undefined, false)],
  );
  const out = await findTrailers({ apiKey: "KEY", fetchFn, now, config: cfg });
  assert.deepEqual(out.map((t) => t.id), ["a"]);
  assert.equal(out[0].views, 2_000_000);
  const search = fetchFn.calls[0];
  assert.equal(search.searchParams.get("key"), "KEY");
  assert.equal(search.searchParams.get("order"), "viewCount");
  assert.equal(search.searchParams.get("publishedAfter"), "2026-11-20T12:00:00.000Z");
  assert.equal(fetchFn.calls[1].searchParams.get("id"), "a,b,d"); // reaction never looked up
});

test("searchWindows covers the last week normally and one window per past week in a backfill", () => {
  const [[after, before]] = searchWindows(now, { searchWindowDays: 7 });
  assert.equal(after.toISOString(), "2026-11-20T12:00:00.000Z");
  assert.equal(before, null);
  const weeks = searchWindows(now, { backfill: "1-3" });
  assert.deepEqual(weeks.map(([a, b]) => [a.toISOString().slice(0, 10), b.toISOString().slice(0, 10)]),
    [["2026-11-13", "2026-11-20"], ["2026-11-06", "2026-11-13"], ["2026-10-30", "2026-11-06"]]);
  assert.equal(searchWindows(now, { backfill: "2" }).length, 1);
  assert.equal(searchWindows(now, { backfill: "nonsense" })[0][1], null);
});

test("a backfill keeps the weeks it finished when the quota runs out", async () => {
  let searches = 0;
  const fetchFn = async (url) => {
    if (url.pathname.endsWith("/search")) {
      if (++searches > 1) return { ok: false, status: 403, statusText: "Forbidden", json: async () => ({ error: { message: "You have exceeded your quota." } }) };
      assert.equal(url.searchParams.get("publishedBefore"), "2026-11-20T12:00:00.000Z");
      return { ok: true, json: async () => ({ items: [s("a", "Movie A | Official Trailer")] }) };
    }
    return { ok: true, json: async () => ({ items: [v("a", "Movie A | Official Trailer", 2_000_000, "2026-11-15T10:00:00Z")] }) };
  };
  const out = await findTrailers({ apiKey: "K", fetchFn, now, config: cfg, backfill: "1-4" });
  assert.deepEqual(out.map((t) => t.id), ["a"]);
});

test("findTrailers surfaces API errors clearly", async () => {
  const fetchFn = async () => ({ ok: false, status: 403, statusText: "Forbidden", json: async () => ({ error: { message: "quotaExceeded" } }) });
  await assert.rejects(findTrailers({ apiKey: "K", fetchFn, now, config: cfg }), /search failed \(403\): quotaExceeded/);
});

test("merge refreshes view counts, drops expired trailers and sorts newest first", () => {
  const existing = [
    { id: "old", title: "Old | Official Trailer", publishedAt: "2026-08-01T00:00:00Z", views: 9 },
    { id: "a", title: "Alpha | Official Trailer", publishedAt: "2026-11-20T00:00:00Z", views: 100 },
  ];
  const fresh = [
    { id: "a", title: "Alpha | Official Trailer", publishedAt: "2026-11-20T00:00:00Z", views: 500, embeddable: true },
    { id: "b", title: "Bravo | Official Trailer", publishedAt: "2026-11-26T00:00:00Z", views: 300, embeddable: true },
  ];
  const out = merge(existing, fresh, { now, config: cfg });
  assert.deepEqual(out.map((t) => t.id), ["b", "a"]);
  assert.equal(out[1].views, 500);
  assert.equal("embeddable" in out[0], false);
});

import { isEnglish, movieKey, dedupe } from "../fetch-trailers.mjs";

test("isTrailer drops fan commentary, clickbait, games and music", () => {
  for (const title of [
    "Marvel is hiding someone in Doomsday trailer!",
    "SPIDER-MAN HIDDEN IN AVENGERS DOOMSDAY FINAL TRAILER🔥😱",
    "ANÁLISE DO TRAILER FINAL DE VINGADORES DOOMSDAY",
    "TOP FAN REACTIONS | AVENGERS DOOMSDAY FINAL TRAILER",
    "Barkley | Poppy Playtime Chapter 6 Teaser Trailer",
    "LNGSHOT - 'Beep Beep' Official MV Teaser",
    "OFFICIAL TEASER | Magic Lover Series",
    "Inji Vellam - Notion Trailer | Vijay Sethupathi",
  ]) assert.ok(!isTrailer({ title, channelTitle: "x" }), title);
  assert.ok(isTrailer({ title: "Avengers: Doomsday | Final Trailer | In Theaters December 18", channelTitle: "Marvel Entertainment" }));
});

test("isEnglish requires a listed channel, then checks language, title and channel", () => {
  const studios = { channels: ["marvel entertainment", "netflix"] };
  assert.ok(isEnglish({ title: "Avengers: Doomsday | Final Trailer", channelTitle: "Marvel Entertainment", audioLanguage: "en" }, studios));
  assert.ok(!isEnglish({ title: "Cosmic Samson Trailer", channelTitle: "Think Music India", audioLanguage: "en" }, studios));
  assert.ok(!isEnglish({ title: "Vrushakarma Official Trailer", channelTitle: "Sri Venkateswara Creations" }, studios));
  assert.ok(isEnglish({ title: "Anything", audioLanguage: "en-US" }, { channels: [] }));
  assert.ok(!isEnglish({ title: "Vrushakarma Official Trailer", audioLanguage: "te" }, { channels: [] }));
  assert.ok(isEnglish({ title: "Dune: Part Three - Exclusive Teaser Trailer (2026)", channelTitle: "IGN" }, { channels: [] }));
  assert.ok(isEnglish({ title: "Avengers: Doomsday | Final Trailer", channelTitle: "Marvel Entertainment" }, { channels: [] }));
  assert.ok(!isEnglish({ title: "Vingadores - Doutor Destino | Trailer Final Dublado", channelTitle: "ingresso.com" }, { channels: [] }));
  assert.ok(!isEnglish({ title: "K-POP: THE DEBUT | Official Trailer 케이팝 슈퍼스타 | 공식 예고편", channelTitle: "Paramount" }, { channels: [] }));
  assert.ok(!isEnglish({ title: "Cosmic Samson Trailer", channelTitle: "Think Music India" }, { channels: [] }));
});

test("dedupe collapses re-uploads of one trailer but keeps new versions", () => {
  assert.equal(movieKey("Avengers: Doomsday | Final Trailer | In Cinemas December 17"), "avengers doomsday");
  assert.equal(movieKey("Official Trailer - Chaalchitro: The Ekchala Murders | Tota"), "chaalchitro the ekchala murders");
  const list = [
    { id: "a", title: "Avengers: Doomsday | Final Trailer | Marvel BE", views: 800, publishedAt: "2026-11-23T15:00:00Z" },
    { id: "b", title: "Avengers: Doomsday | Final Trailer | In Theaters December 18", views: 66000, publishedAt: "2026-11-23T14:00:00Z" },
    { id: "c", title: "AVENGERS 5: DOOMSDAY Official Final Trailer (2026) Marvel", views: 500, publishedAt: "2026-11-24T09:00:00Z" },
    { id: "d", title: "Hail Mary - Official Trailer", views: 10, publishedAt: "2026-11-23T00:00:00Z" },
    { id: "e", title: "Project Hail Mary | Official Trailer", views: 20, publishedAt: "2026-11-23T00:00:00Z" },
    { id: "f", title: "Avengers: Doomsday | Official Trailer", views: 90000, publishedAt: "2026-10-20T14:00:00Z" },
  ];
  assert.deepEqual(dedupe(list, { sameTrailerDays: 3 }).map((t) => t.id), ["b", "d", "e", "f"]);
});

import { movieName, summaryFromDescription, addSummaries } from "../fetch-trailers.mjs";

test("movieName pulls the movie out of a trailer title", () => {
  assert.equal(movieName("Avengers: Doomsday | Final Trailer | In Theaters December 18"), "Avengers: Doomsday");
  assert.equal(movieName("Dune: Part Three - Exclusive Teaser Trailer (2026) Timothée Chalamet"), "Dune: Part Three");
  assert.equal(movieName("Mr. Irrelevant | New Trailer (2026 Movie) - David Corenswet"), "Mr. Irrelevant");
});

test("summaryFromDescription keeps the plot paragraph and drops promo lines", () => {
  const d = "The end is near.\n\nIn a world shattered by Doctor Doom, the Avengers must reunite to stop a threat to every reality.\n\nSubscribe: https://youtube.com/x\n#Avengers";
  assert.equal(summaryFromDescription(d), "In a world shattered by Doctor Doom, the Avengers must reunite to stop a threat to every reality.");
  assert.equal(summaryFromDescription("Watch now! https://x.com #movie"), "");
  assert.equal(summaryFromDescription("Netflix is one of the world’s leading entertainment services with over 300 million paid memberships in over 190 countries."), "");
});

test("addSummaries uses TMDB once per movie, then falls back to the description", async () => {
  const calls = [];
  const fetchFn = async (url) => {
    const q = url.searchParams.get("query");
    if (url.pathname === "/3/movie/1/release_dates") {
      return { ok: true, json: async () => ({ results: [
        { iso_3166_1: "GB", release_dates: [{ type: 3, release_date: "2026-12-16T00:00:00.000Z" }] },
        { iso_3166_1: "US", release_dates: [{ type: 1, release_date: "2026-12-14T00:00:00.000Z" }, { type: 3, release_date: "2026-12-18T00:00:00.000Z" }] } ] }) };
    }
    if (url.pathname.endsWith("/release_dates")) return { ok: true, json: async () => ({ results: [] }) };
    if (url.pathname.endsWith("/tv")) {
      return { ok: true, json: async () => ({ results: q === "The Murder Case" ? [{ name: "The Murder Case", first_air_date: "2026-11-30" }] : [] }) };
    }
    calls.push(q);
    const results = q === "Avengers: Doomsday"
      ? [{ id: 1, title: "Avengers: Doomsday", overview: "Doom arrives.", release_date: "2026-12-16", popularity: 99 },
         { id: 2, title: "Avengers: Doomsday Fan Cut", overview: "x", release_date: "2026-01-01", popularity: 1 }]
      : [];
    return { ok: true, json: async () => ({ results }) };
  };
  const trailers = [
    { id: "a", title: "Avengers: Doomsday | Final Trailer", descriptionSummary: "Desc A." },
    { id: "b", title: "Avengers: Doomsday | Official Trailer", descriptionSummary: "Desc B." },
    { id: "c", title: "Paper Tiger - Final Trailer", descriptionSummary: "Two brothers chase a dream." },
    { id: "d", title: "The Murder Case | Official Trailer", descriptionSummary: "Netflix boilerplate." },
    { id: "e", title: "TIMBERLAKE — Official Trailer", movieTitle: "Justin Timberlake: Iconic", tmdbId: 9, summary: "Wrong film." },
  ];
  await addSummaries(trailers, { tmdbKey: "k", fetchFn, now: new Date("2026-11-27") });
  assert.deepEqual(calls, ["Avengers: Doomsday", "Paper Tiger", "The Murder Case", "TIMBERLAKE"]);
  assert.equal(trailers[3].isTv, true);
  assert.equal(trailers[4].tmdbId, undefined); // stale fuzzy match cleared
  assert.equal(trailers[4].summary, undefined);
  assert.equal(trailers[0].summary, "Doom arrives.");
  assert.equal(trailers[1].releaseDate, "2026-12-18"); // US theatrical date, not TMDB's main (UK) date
  assert.equal(trailers[1].releaseRegion, "US");
  assert.equal(trailers[2].summary, "Two brothers chase a dream.");
  const noKey = [{ id: "d", title: "X | Trailer", descriptionSummary: "Fallback." }];
  await addSummaries(noKey, {});
  assert.equal(noKey[0].summary, "Fallback.");
});

import { CATEGORIES, dropWrongFeed, lookupMovie } from "../fetch-trailers.mjs";

test("each feed keeps its own kind of trailer", () => {
  const ok = (title, channelTitle, cat) => isTrailer({ title, channelTitle }, CATEGORIES[cat]);
  assert.ok(ok("The Bear Season 5 | Official Trailer", "FX Networks", "tv"));
  assert.ok(!ok("The Bear Season 5 | Official Trailer", "FX Networks", "movies"));
  assert.ok(ok("Marvel 1943 - Official Gameplay Trailer | PS5 Games", "PlayStation", "games"));
  assert.ok(!ok("Marvel 1943 - Official Gameplay Trailer | PS5 Games", "PlayStation", "tv"));
  // IGN posts everything, so in the TV and game feeds its titles must say what they are.
  assert.ok(!ok("Dune: Part Three - Exclusive Teaser Trailer", "IGN", "games"));
  assert.ok(!ok("Dune: Part Three - Exclusive Teaser Trailer", "IGN", "tv"));
  assert.ok(ok("Ghost of Yotei - Official Launch Trailer", "IGN", "games"));
  assert.ok(ok("Dune: Part Three - Exclusive Teaser Trailer", "IGN", "movies"));
  assert.equal(movieName("The Bear Season 5 | Official Trailer"), "The Bear");
  assert.equal(movieName("Tuesday Morning - Release Date Reveal Trailer | PS5 Games"), "Tuesday Morning");
  assert.equal(movieName("KuloNiku: Bowl Up! – Launch Trailer – Nintendo Switch 2"), "KuloNiku: Bowl Up!");
  assert.equal(movieName("Tuesday Morning - Official Release Date Trailer"), "Tuesday Morning");
});

test("dropWrongFeed removes TV from movies, non-English originals and unknown streamer titles", () => {
  const list = () => [
    { id: "a", channelTitle: "Marvel Entertainment", tmdbId: 1, originalLanguage: "en" },
    { id: "b", channelTitle: "Netflix", isTv: true },
    { id: "c", channelTitle: "Netflix", tmdbId: 2, originalLanguage: "hi" },
    { id: "d", channelTitle: "Netflix" },
    { id: "e", channelTitle: "NEON" },
  ];
  assert.deepEqual(dropWrongFeed(list(), CATEGORIES.movies, "key").map((t) => t.id), ["a", "e"]);
  assert.deepEqual(dropWrongFeed(list(), CATEGORIES.movies, "").map((t) => t.id), ["a", "c", "d", "e"]);
  assert.deepEqual(dropWrongFeed([{ id: "f", isMovie: true }], CATEGORIES.tv, "key"), []);
});

test("TV lookups use TMDB's TV search and flag films", async () => {
  const fetchFn = async (url) => ({ ok: true, json: async () => ({ results: url.pathname.endsWith("/tv")
    ? (url.searchParams.get("query") === "The Bear" ? [{ id: 7, name: "The Bear", overview: "A chef.", first_air_date: "2022-06-23", original_language: "en" }] : [])
    : [{ id: 8, title: "Some Film", overview: "x", release_date: "2026-05-01" }] }) });
  const show = await lookupMovie("The Bear", { tmdbKey: "k", fetchFn, now: new Date("2026-11-27"), type: "tv" });
  assert.deepEqual(show, { movieTitle: "The Bear", summary: "A chef.", releaseDate: "2022-06-23", tmdbId: 7, originalLanguage: "en" });
  assert.deepEqual(await lookupMovie("Some Film", { tmdbKey: "k", fetchFn, now: new Date("2026-11-27"), type: "tv" }), { isMovie: true });
});

test("the games feed merges an update's trailer into the game's", () => {
  const list = [
    { id: "a", title: "The Division 2 - Official Spearfall Launch Trailer", views: 72000, publishedAt: "2026-11-25T16:00:00Z" },
    { id: "b", title: "The Division 2: Spearfall - Official Launch Trailer", views: 236000, publishedAt: "2026-11-25T15:00:00Z" },
  ];
  assert.deepEqual(dedupe(list, CATEGORIES.games).map((t) => t.id), ["b"]);
  assert.deepEqual(dedupe(list, CATEGORIES.movies).map((t) => t.id), ["a", "b"]);
});

import { pickUsDate } from "../fetch-trailers.mjs";
test("pickUsDate prefers US theatrical, or digital for streamers", () => {
  const r = [{ iso_3166_1: "US", release_dates: [
    { type: 2, release_date: "2026-11-01T00:00:00.000Z" }, { type: 4, release_date: "2026-11-20T00:00:00.000Z" } ] }];
  assert.equal(pickUsDate(r), "2026-11-01");
  assert.equal(pickUsDate(r, true), "2026-11-20");
  assert.equal(pickUsDate([{ iso_3166_1: "FR", release_dates: [{ type: 3, release_date: "2026-11-01" }] }]), "");
});

test("game trailers from IGN stay out of the movie feed", async () => {
  const { isGameInMovies, CATEGORIES: C, dropWrongFeed: drop } = await import("../fetch-trailers.mjs");
  const ironMan = { id: "g1", channelTitle: "IGN", title: "Marvel's Iron Man - Official Reveal Teaser Trailer",
    descriptionSummary: "Take a look at the Reveal Teaser Trailer for Marvel's Iron Man, an upcoming third-person action game developed by EA Motive." };
  const tombRaider = { id: "g2", channelTitle: "IGN", title: "Tomb Raider: Legacy of Atlantis - Official 30th Anniversary Teaser Trailer",
    descriptionSummary: "Tomb Raider: Legacy of Atlantis launches on February 12, 2027, for PlayStation 5 (PS5), Xbox Series X|S, and PC (Steam)." };
  const unknownIgn = { id: "g3", channelTitle: "IGN", title: "Helldivers 2 - Official 'Secrets Beneath the Sands' Teaser Trailer", descriptionSummary: "" };
  const igMovie = { id: "m1", channelTitle: "IGN", title: "Dune: Part Three - Exclusive Teaser Trailer (2026)", tmdbId: 1170608 };
  // "Open World" in a film title, and a film based on a game that TMDB knows, are movies.
  const jumanji = { id: "m2", channelTitle: "Sony Pictures Entertainment", title: "JUMANJI: OPEN WORLD - New Trailer (4K)" };
  const adaptation = { id: "m3", channelTitle: "Legendary", title: "Street Fighter | Official Trailer", tmdbId: 1, descriptionSummary: "Based on the video game." };
  assert.equal(isGameInMovies(ironMan, ""), true);
  assert.equal(isGameInMovies(tombRaider, ""), true);
  assert.equal(isGameInMovies(unknownIgn, "key"), true);
  assert.equal(isGameInMovies(unknownIgn, ""), false); // without TMDB there is no way to tell
  for (const t of [igMovie, jumanji, adaptation]) assert.equal(isGameInMovies(t, "key"), false, t.title);
  const list = [ironMan, tombRaider, unknownIgn, igMovie, jumanji, adaptation].map((t) => ({ ...t }));
  assert.deepEqual(drop(list, C.movies, "key").map((t) => t.id), ["m1", "m2", "m3"]);
  // Games and TV run before movies, so the movie feed skips what the games feed claimed.
  assert.deepEqual(Object.keys(C), ["tv", "games", "movies"]);
});

test("a game's trailer from a film channel is caught by the games feed's names", async () => {
  const { gameKeys, namedLikeGame } = await import("../fetch-trailers.mjs");
  const games = gameKeys([{ title: "Marvel's Iron Man - Official Reveal Trailer" }, { title: "GTA 6 - Official Trailer" }]);
  // Marvel Entertainment's upload: curly apostrophe, no game words anywhere.
  assert.equal(namedLikeGame({ title: "Marvel’s Iron Man | Official Reveal Trailer" }, games), true);
  assert.equal(namedLikeGame({ title: "Avengers: Doomsday | Final Trailer" }, games), false);
  assert.equal(namedLikeGame({ title: "Iron Man | Official Trailer" }, games), false);
});

test("game season trailers stay out of the TV feed", async () => {
  const { CATEGORIES: C, dropWrongFeed: drop } = await import("../fetch-trailers.mjs");
  const list = [
    { id: "g", channelTitle: "IGN", title: "Gears of War: E-Day - Official Season 2 Trailer", descriptionSummary: "Don't miss the Season 2 Trailer for Gears of War: E-Day, the latest third-person action shooter." },
    { id: "s", channelTitle: "Rotten Tomatoes TV", title: "The Gilded Age Season 4 Episode 6 Trailer", descriptionSummary: "US Air Date: December 6, 2026 Network: HBO & HBO Max" },
  ];
  assert.deepEqual(drop(list, C.tv, "key").map((t) => t.id), ["s"]);
});

test("studio channel uploads are found even when search misses them", async () => {
  const CH = "UCJ6nMHaJPZvsJ-HmUmj1SeA";
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.pathname.endsWith("/search")) return { ok: true, json: async () => ({ items: [] }) };
    if (url.pathname.endsWith("/playlistItems")) {
      assert.equal(url.searchParams.get("playlistId"), "UU" + CH.slice(2));
      const item = (id, title, published) => ({
        snippet: { title, videoOwnerChannelTitle: "Lionsgate Movies" },
        contentDetails: { videoId: id, videoPublishedAt: published },
      });
      return { ok: true, json: async () => ({ items: [
        item("new", "Visitation (2027) Official Trailer - Olivia Cooke", "2026-11-26T17:00:00Z"),
        item("clip", "Visitation | Official Clip", "2026-11-26T17:00:00Z"),
        item("old", "Killing Castro Official Trailer", "2026-10-01T17:00:00Z"),
      ] }) };
    }
    const ids = url.searchParams.get("id").split(",");
    return { ok: true, json: async () => ({ items: ids.map((id) => v(id, "Visitation (2027) Official Trailer - Olivia Cooke", 4_600_000)) }) };
  };
  const out = await findTrailers({ apiKey: "K", fetchFn, now, config: { ...cfg, channelIds: [CH, "not-an-id"] } });
  assert.deepEqual(out.map((t) => t.id), ["new"]);
  assert.equal(calls.filter((u) => u.pathname.endsWith("/playlistItems")).length, 1);
});
