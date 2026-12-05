#!/usr/bin/env node
// Finds each game's IGDB page, so game listings can link straight to igdb.com/games/<slug>.
// Writes data/igdb.json: { "<igdbKey(name)>": { slug, checked } }, where slug is "" when IGDB has no game
// with exactly that name (build-pages.mjs then links an IGDB search instead, so we never link a wrong game).
// Needs a Twitch app's client id and secret (TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET): IGDB's API runs on
// Twitch accounts. Without them this does nothing. Runs after fetch-trailers.mjs, before build-pages.mjs.
// No dependencies.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { movieName } from "./fetch-trailers.mjs";
import { igdbKey } from "./build-pages.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RECHECK_DAYS = 7; // a game with no match yet is looked up again after this many days (IGDB adds games often)
const MAX_LOOKUPS = 300; // per run; IGDB allows 4 requests a second, so this is about 1.5 minutes at most

// Names to try for one game: as written, then without a trailing " - Story trailer" style part.
export function candidates(name) {
  const out = [name];
  const short = name.split(/\s[|–—-]\s|\s\|/)[0].trim();
  if (short && short !== name) out.push(short);
  return out.filter((n) => igdbKey(n));
}

// The best exact-name match from IGDB search results: the main game over editions, mods and updates,
// then the most-rated one.
export function pickGame(results, name) {
  const key = igdbKey(name);
  const exact = (results || []).filter((g) => g.slug && igdbKey(g.name) === key);
  const main = (g) => (g.version_parent || g.parent_game ? 0 : 1);
  exact.sort((a, b) => main(b) - main(a) || (b.total_rating_count || 0) - (a.total_rating_count || 0) || (b.hypes || 0) - (a.hypes || 0));
  return exact[0] || null;
}

export async function twitchToken({ clientId, clientSecret, fetchFn = fetch }) {
  const res = await fetchFn("https://id.twitch.tv/oauth2/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials" }),
  });
  if (!res.ok) throw new Error(`Twitch token (${res.status}): ${await res.text()}`);
  return (await res.json()).access_token;
}

export async function searchGames(name, { clientId, token, fetchFn = fetch }) {
  const q = name.replace(/["\\]/g, " ");
  const res = await fetchFn("https://api.igdb.com/v4/games", {
    method: "POST", headers: { "Client-ID": clientId, Authorization: `Bearer ${token}`, Accept: "application/json" },
    body: `search "${q}"; fields name,slug,version_parent,parent_game,total_rating_count,hypes; limit 20;`,
  });
  if (!res.ok) throw new Error(`IGDB search (${res.status}): ${await res.text()}`);
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Look up every name not yet known (or unmatched and due a recheck). Mutates and returns cache.
export async function lookupAll(names, cache, { clientId, token, fetchFn = fetch, now = new Date(), wait = 260, max = MAX_LOOKUPS }) {
  let calls = 0;
  for (const name of names) {
    const key = igdbKey(name);
    const prev = cache[key];
    if (!key || prev?.slug || (prev && now - new Date(prev.checked) < RECHECK_DAYS * 864e5)) continue;
    let found = null;
    for (const n of candidates(name)) {
      if (calls >= max) return cache;
      calls++;
      found = pickGame(await searchGames(n, { clientId, token, fetchFn }), n);
      if (wait) await sleep(wait);
      if (found) break;
    }
    cache[key] = { slug: found?.slug || "", checked: now.toISOString().slice(0, 10) };
  }
  return cache;
}

async function main() {
  const clientId = process.env.TWITCH_CLIENT_ID, clientSecret = process.env.TWITCH_CLIENT_SECRET;
  if (!clientId || !clientSecret) { console.log("IGDB: no TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET, so game links stay IGDB searches."); return; }
  const file = path.join(ROOT, "data", "igdb.json");
  let cache = {};
  try { cache = JSON.parse(await readFile(file, "utf8")); } catch {}
  const names = new Set();
  try { for (const e of Object.values(JSON.parse(await readFile(path.join(ROOT, "data", "pages.json"), "utf8")).games || {})) if (e.name) names.add(e.name); } catch {}
  try { for (const t of JSON.parse(await readFile(path.join(ROOT, "data", "games.json"), "utf8")).trailers || []) names.add(t.movieTitle || movieName(t.title)); } catch {}
  try {
    const token = await twitchToken({ clientId, clientSecret });
    await lookupAll([...names], cache, { clientId, token });
  } catch (e) {
    console.warn(`IGDB lookup stopped: ${e.message}`); // keep what was found; links fall back to search
  }
  await writeFile(file, JSON.stringify(cache, null, 1) + "\n");
  const matched = Object.values(cache).filter((c) => c.slug).length;
  console.log(`IGDB: ${matched} of ${Object.keys(cache).length} games linked directly.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
