// Cloudflare Worker for trailerfeed.io.
// - fetch: the site is static files. Cloudflare serves them before this code runs, so this only
//   sees requests for paths that don't exist, and hands them back to the assets (404 page).
// - scheduled: GitHub often starts its own scheduled runs hours late, so Cloudflare keeps time
//   instead and asks GitHub to start the "Update trailers" workflow (crons in wrangler.jsonc).
//   Needs the Worker secret GITHUB_TOKEN: a fine-grained token for vertigo778/trailerfeed
//   with "Actions: Read and write" permission.
const REPO = "vertigo778/trailerfeed";
const WORKFLOW = "update-trailers.yml";

export async function startRefresh(env, fetchImpl = fetch) {
  if (!env.GITHUB_TOKEN) throw new Error("GITHUB_TOKEN secret is not set");
  const res = await fetchImpl(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "trailerfeed-scheduler",
    },
    body: JSON.stringify({ ref: "main" }),
  });
  if (res.status !== 204) throw new Error(`GitHub answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

export default {
  fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
  async scheduled(event, env) {
    await startRefresh(env);
    console.log(`Started ${WORKFLOW} for cron "${event.cron}"`);
  },
};
