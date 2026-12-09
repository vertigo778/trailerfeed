// Emails newsletter subscribers when a refresh adds new movie trailers (Movies tab only).
//
// Runs in the update workflow after build-pages.mjs. It compares data/trailers.json with
// data/emailed.json (the trailer ids already handled), sends one Buttondown email listing the new
// ones, then records them so no trailer is ever emailed twice.
//
// Studios, IGN and KinoCheck each upload their own copy of a film's trailer, often a day apart, and
// each copy has its own video id. So data/emailed-movies.json also records which teaser or trailer
// of which film went out, and the same one is never emailed again in another upload. A film's next
// teaser or trailer still goes out. "Trailer tomorrow" announcement clips are skipped, so the real
// trailer goes out instead.
//
//   BUTTONDOWN_API_KEY   required to send; without it the script only records ids (no email)
//   NEWSLETTER_STATUS    optional: "draft" saves the email as a Buttondown draft instead of sending
//   NEWSLETTER_MAX_AGE_DAYS  optional: only email trailers uploaded in the last N days (default 3)
//   BACKFILL_WEEKS       set on backfill runs: old trailers found by a backfill are never emailed
//   SITE_URL             optional, defaults to config/links.json siteUrl
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { trailerType } from "./build-pages.mjs";
import { gameKeys, namedLikeGame, isGameInMovies } from "./fetch-trailers.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KEEP_IDS_DAYS = 120; // forget handled ids after this long (the feed keeps 26 weeks, but only recent ones can be new)

// The keys a trailer's film is known by: its TMDB id when matched, and its page slug. Either one
// matching an emailed film counts, so a re-upload titled differently is still caught.
export function movieKeys(t) {
  const keys = [];
  if (t.tmdbId) keys.push(`tmdb:${t.tmdbId}`);
  if (t.movieSlug) keys.push(`slug:${t.movieSlug}`);
  if (!keys.length && t.id) keys.push(`video:${t.id}`);
  return keys;
}

// Which release of a film a video is: its kind (teaser, trailer, final trailer, TV spot...) and its
// number when the title gives one ("Teaser 2", "Official Trailer 2", "2nd Trailer"). n is null when
// the title has no number.
export function releaseOf(t) {
  const s = (t.title || "").toLowerCase();
  const kind = /final trailer/.test(s) ? "final"
    : /teaser/.test(s) ? "teaser"
    : /tv spot|\bspot\b/.test(s) ? "spot"
    : /\bclip\b/.test(s) ? "clip"
    : /featurette|behind the scenes/.test(s) ? "featurette"
    : "trailer";
  const num = s.match(/(?:teaser|trailer|spot)\s*#?\s*(\d)\b(?!\d)/) || s.match(/\b(\d)(?:st|nd|rd|th) (?:official )?(?:teaser|trailer)/);
  return { kind, n: num ? Number(num[1]) : null };
}

// The keys an emailed release is recorded under, e.g. "tmdb:911916|teaser|1". A title without a
// number is recorded as number 1.
export function releaseKeys(t) {
  const { kind, n } = releaseOf(t);
  return movieKeys(t).map((k) => `${k}|${kind}|${n || 1}`);
}

// Has this exact teaser or trailer of this film gone out already, in any upload? A numbered one
// ("Teaser 2") matches only that number. One without a number matches any emailed release of the
// same kind, because studios and IGN often drop or add the number on the same video.
export function alreadyEmailed(t, emailedMovies) {
  const { kind, n } = releaseOf(t);
  const recorded = Object.keys(emailedMovies);
  return movieKeys(t).some((k) => n
    ? emailedMovies[`${k}|${kind}|${n}`]
    : recorded.some((r) => r.startsWith(`${k}|${kind}|`)));
}

// Clips that only announce a trailer ("Teaser Trailer Tomorrow") aren't the trailer itself.
export const isAnnouncement = (t) => /\b(trailer|teaser)s?\s+(tomorrow|tonight)\b/i.test(t.title || "");

// Which trailers in the feed should go out: not handled before, uploaded recently, and not a
// teaser or trailer of that film that was already emailed in another upload. Game trailers never
// go out, even if one slips into the movie feed: no TMDB film match plus a game's name (from the
// games feed) or a game-like description.
export function pickNew(trailers, emailed, { now = new Date(), maxAgeDays = 3, games = new Set(), emailedMovies = {} } = {}) {
  const cutoff = now.getTime() - maxAgeDays * 86400000;
  const seen = new Set();
  const game = (t) => !t.tmdbId && (namedLikeGame(t, games) || isGameInMovies(t, ""));
  return trailers
    .filter((t) => t.id && !emailed[t.id] && Date.parse(t.publishedAt) >= cutoff && !game(t) && !isAnnouncement(t) && !alreadyEmailed(t, emailedMovies))
    .sort((a, b) => (b.views || 0) - (a.views || 0))
    .filter((t) => { // one entry per film; the most-viewed new trailer wins
      const keys = movieKeys(t);
      if (keys.some((k) => seen.has(k))) return false;
      keys.forEach((k) => seen.add(k));
      return true;
    });
}

// Records the releases in an email as sent at `now`, and forgets ones older than keepDays.
export function recordMovies(emailedMovies, items, { now = new Date(), keepDays = 365 } = {}) {
  const next = { ...emailedMovies };
  for (const t of items) for (const k of releaseKeys(t)) next[k] = now.toISOString();
  const keepFrom = now.getTime() - keepDays * 86400000;
  for (const [k, at] of Object.entries(next)) if (Date.parse(at) < keepFrom) delete next[k];
  return next;
}

const nameOf = (t) => t.movieTitle || t.title;
const andList = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const longDate = (d) => new Date(d.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export function subjectFor(items) {
  if (items.length === 1) return `New trailer: ${nameOf(items[0])} (${trailerType(items[0].title)})`;
  const names = items.slice(0, 3).map(nameOf);
  const more = items.length > 3 ? ` and ${items.length - 3} more` : "";
  return `${items.length} new movie trailers: ${more ? names.join(", ") : andList(names)}${more}`;
}

export function bodyFor(items, { siteUrl, now = new Date() }) {
  const campaign = `new-trailers-${now.toISOString().slice(0, 10)}`;
  const utm = `utm_source=newsletter&utm_medium=email&utm_campaign=${campaign}`;
  const today = now.toISOString().slice(0, 10);
  const blocks = items.map((t) => {
    const url = t.pagePath ? `${siteUrl}/${t.pagePath}?${utm}` : `https://www.youtube.com/watch?v=${t.id}`;
    const lines = [`## [${nameOf(t)}: ${trailerType(t.title)}](${url})`];
    if (t.thumbnail) lines.push(`[![${nameOf(t).replace(/[[\]]/g, "")}](${t.thumbnail})](${url})`);
    const summary = t.summary || t.descriptionSummary;
    if (summary) lines.push(summary);
    if (t.releaseDate) lines.push(`*${t.releaseDate > today ? "Coming" : "Released"} ${longDate(t.releaseDate)}*`);
    return lines.join("\n\n");
  });
  const intro = items.length === 1 ? "A new movie trailer just dropped." : `${items.length} new movie trailers just dropped.`;
  return `${intro}\n\n${blocks.join("\n\n")}\n\n---\n\nSee every new trailer on [Trailerfeed](${siteUrl}/movies/?${utm}).\n`;
}

export async function sendEmail({ apiKey, subject, body, status = "about_to_send", fetchImpl = fetch }) {
  const res = await fetchImpl("https://api.buttondown.com/v1/emails", {
    method: "POST",
    headers: {
      Authorization: `Token ${apiKey}`,
      "Content-Type": "application/json",
      // Buttondown asks API keys to confirm once that they really mean to send (not draft).
      "X-Buttondown-Live-Dangerously": "true",
    },
    body: JSON.stringify({ subject, body, status }),
  });
  if (!res.ok) throw new Error(`Buttondown answered ${res.status}: ${(await res.text()).slice(0, 500)}`);
  return res.json();
}

async function main() {
  const now = new Date();
  const config = JSON.parse(await readFile(path.join(ROOT, "config", "links.json"), "utf8"));
  const siteUrl = (process.env.SITE_URL || config.siteUrl).replace(/\/+$/, "");
  const feed = JSON.parse(await readFile(path.join(ROOT, "data", "trailers.json"), "utf8"));
  const emailedFile = path.join(ROOT, "data", "emailed.json");
  let emailed = null;
  try { emailed = JSON.parse(await readFile(emailedFile, "utf8")); } catch {}
  const moviesFile = path.join(ROOT, "data", "emailed-movies.json");
  let emailedMovies = {};
  try { emailedMovies = JSON.parse(await readFile(moviesFile, "utf8")); } catch {}

  const markAll = async () => {
    const next = { ...(emailed || {}) };
    for (const t of feed.trailers) if (t.id && !next[t.id]) next[t.id] = now.toISOString();
    const keepFrom = now.getTime() - KEEP_IDS_DAYS * 86400000;
    for (const [id, at] of Object.entries(next)) if (Date.parse(at) < keepFrom) delete next[id];
    await writeFile(emailedFile, JSON.stringify(next, null, 2) + "\n");
  };

  if (!emailed) {
    console.log("No data/emailed.json yet: recording the current feed so only trailers from now on are emailed.");
    return markAll();
  }
  if (process.env.BACKFILL_WEEKS) {
    console.log("Backfill run: recording found trailers without emailing.");
    return markAll();
  }
  let games = new Set();
  try { games = gameKeys(JSON.parse(await readFile(path.join(ROOT, "data", "games.json"), "utf8")).trailers); } catch {}
  const items = pickNew(feed.trailers, emailed, { now, maxAgeDays: Number(process.env.NEWSLETTER_MAX_AGE_DAYS) || 3, games, emailedMovies });
  if (!items.length) {
    console.log("No new movie trailers to email.");
    return markAll();
  }
  const subject = subjectFor(items);
  const apiKey = process.env.BUTTONDOWN_API_KEY;
  if (!apiKey) {
    console.log(`BUTTONDOWN_API_KEY is not set, so no email was sent. Would have sent: "${subject}"`);
    return markAll();
  }
  const status = process.env.NEWSLETTER_STATUS === "draft" ? "draft" : "about_to_send";
  try {
    await sendEmail({ apiKey, subject, body: bodyFor(items, { siteUrl, now }), status });
    console.log(`${status === "draft" ? "Saved draft" : "Sent"}: "${subject}"`);
    const nextMovies = recordMovies(emailedMovies, items, { now });
    await writeFile(moviesFile, JSON.stringify(nextMovies, null, 2) + "\n");
    await markAll();
  } catch (err) {
    // Leave these trailers unrecorded so the next run tries again, and don't block the data commit.
    console.log(`::warning::Newsletter email failed: ${err.message}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
