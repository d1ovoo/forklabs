/**
 * Show HN source: recent Show HN posts that link to a GitHub repo, from the free HN Algolia API.
 * Posts are kept in public.show_hn (badge + small ranking boost in the feed). Repos we haven't
 * met yet are looked up on GitHub and handed to discovery, so they go through the same junk
 * filter, README check, commit history and pool rules as everything else.
 */
import { config } from "./config";
import type { Db } from "./db";
import { getRepo } from "./github/client";
import type { SearchRepo } from "./github/search";
import { chunk, log, sleep } from "./util";

const ALGOLIA = "https://hn.algolia.com/api/v1/search_by_date";
const DAY_MS = 86_400_000;

/** GitHub paths that aren't repos. */
const NOT_OWNERS = new Set(["sponsors", "orgs", "topics", "features", "marketplace", "apps", "settings", "login", "about", "explore", "collections", "trending", "readme", "site", "pricing", "enterprise"]);

/** owner/repo from a GitHub URL, or null. Accepts deep links (/tree/main/…), .git and fragments. */
export function githubRepoFromUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})(?:[/?#]|$)/i);
  if (!m) return null;
  const owner = m[1]!;
  const repo = m[2]!.replace(/\.git$/i, "");
  if (NOT_OWNERS.has(owner.toLowerCase()) || !repo || repo === "." || repo === "..") return null;
  return `${owner}/${repo}`;
}

/** First GitHub repo link in a post: its URL, else a link in the text (HTML-escaped by HN). */
export function repoOfPost(hit: { url?: string | null; story_text?: string | null }): string | null {
  const fromUrl = githubRepoFromUrl(hit.url);
  if (fromUrl) return fromUrl;
  const text = (hit.story_text ?? "").replace(/&#x2F;/g, "/").replace(/&amp;/g, "&");
  for (const m of text.matchAll(/https?:\/\/(?:www\.)?github\.com\/[^\s"'<)]+/gi)) {
    const r = githubRepoFromUrl(m[0]);
    if (r) return r;
  }
  return null;
}

type Hit = { objectID: string; title: string; url?: string | null; story_text?: string | null; points?: number | null; num_comments?: number | null; created_at_i: number };
export type ShowHnPost = { hn_id: number; full_name: string; title: string; points: number; comments: number; posted_at: string };

async function fetchWindow(from: number, until: number): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (let page = 0; ; page++) {
    const params = new URLSearchParams({
      tags: "show_hn",
      numericFilters: `created_at_i>=${from},created_at_i<${until}`,
      hitsPerPage: "1000",
      page: String(page),
    });
    let body: { hits: Hit[]; nbPages: number } | null = null;
    for (let attempt = 1; attempt <= 4 && !body; attempt++) {
      try {
        const res = await fetch(`${ALGOLIA}?${params}`, { headers: { "user-agent": "forklabs-pipeline" } });
        if (res.ok) body = (await res.json()) as { hits: Hit[]; nbPages: number };
        else await sleep(2_000 * attempt);
      } catch {
        await sleep(2_000 * attempt);
      }
    }
    if (!body) throw new Error("HN Algolia API unreachable");
    hits.push(...body.hits);
    if (page + 1 >= body.nbPages) break;
  }
  return hits;
}

/** Show HN posts in the lookback that link to a GitHub repo. */
export async function fetchShowHnPosts(now: Date): Promise<ShowHnPost[]> {
  const { lookbackDays, windowDays } = config.showHn;
  const end = Math.floor(now.getTime() / 1000);
  const out = new Map<number, ShowHnPost>();
  // Algolia stops at 1,000 hits per query: a full window is split in half and read again.
  const read = async (from: number, until: number): Promise<Hit[]> => {
    const hits = await fetchWindow(from, until);
    if (hits.length < 1000 || until - from < 3_600) return hits;
    const mid = Math.floor((from + until) / 2);
    return [...(await read(from, mid)), ...(await read(mid, until))];
  };
  for (let from = end - lookbackDays * 86_400; from < end; from += windowDays * 86_400) {
    for (const h of await read(from, Math.min(end, from + windowDays * 86_400))) {
      const repo = repoOfPost(h);
      if (!repo) continue;
      out.set(Number(h.objectID), {
        hn_id: Number(h.objectID),
        full_name: repo,
        title: h.title.slice(0, 300),
        points: h.points ?? 0,
        comments: h.num_comments ?? 0,
        posted_at: new Date(h.created_at_i * 1000).toISOString(),
      });
    }
  }
  return [...out.values()];
}

/**
 * Store tonight's posts and return GitHub metadata for Show HN repos that aren't in the pool yet
 * (looked up by name; ids recorded so the feed can match them). `pool` = ids already in the pool.
 */
export async function runShowHnStage(db: Db | null, now: Date, pool: ReadonlySet<number>, skip: (ids: number[]) => Promise<Set<number>>) {
  const posts = await fetchShowHnPosts(now);
  if (!db) {
    log("showhn", `${posts.length} posts with a GitHub repo (dry run)`);
    return { repos: [] as SearchRepo[], ids: new Set<number>(), stats: { posts: posts.length } };
  }
  for (const batch of chunk(posts, 500)) {
    const { error } = await db.from("show_hn").upsert(batch, { onConflict: "hn_id" });
    if (error) throw new Error(`show_hn upsert: ${error.message}`);
  }
  // Drop posts that fell out of the lookback.
  await db.from("show_hn").delete().lt("posted_at", new Date(now.getTime() - config.showHn.lookbackDays * DAY_MS).toISOString());

  // Repos never looked up (repo_id null), newest posts first. 0 marks "not found on GitHub".
  const { data: unknown } = await db.from("show_hn").select("full_name").is("repo_id", null).order("posted_at", { ascending: false }).limit(config.showHn.maxLookups * 2);
  const names = [...new Set((unknown ?? []).map((r) => String(r.full_name)))].slice(0, config.showHn.maxLookups);

  const found: SearchRepo[] = [];
  let missing = 0;
  for (const name of names) {
    const repo = await getRepo<SearchRepo & { private?: boolean }>(name);
    const id = repo && !repo.private ? repo.id : 0;
    if (!id) missing++;
    else found.push(repo!);
    await db.from("show_hn").update({ repo_id: id }).ilike("full_name", name.replace(/([%_\\])/g, "\\$1"));
  }

  // Known Show HN repos outside the pool also get another look (unless turned away recently).
  const { data: known } = await db.from("show_hn").select("repo_id, full_name").gt("repo_id", 0);
  const outside = [...new Set((known ?? []).map((r) => Number(r.repo_id)))].filter((id) => !pool.has(id) && !found.some((f) => f.id === id));
  const rejected = await skip(outside);
  const retry = (known ?? []).filter((r) => outside.includes(Number(r.repo_id)) && !rejected.has(Number(r.repo_id)));
  const retryNames = [...new Set(retry.map((r) => String(r.full_name)))].slice(0, Math.max(0, config.showHn.maxLookups - names.length));
  for (const name of retryNames) {
    const repo = await getRepo<SearchRepo & { private?: boolean }>(name);
    if (repo && !repo.private) found.push(repo);
  }

  const ids = new Set([...(known ?? []).map((r) => Number(r.repo_id)), ...found.map((r) => r.id)]);
  const stats = { posts: posts.length, lookedUp: names.length, notOnGitHub: missing, retried: retryNames.length, candidates: found.length };
  log("showhn", "done", stats);
  return { repos: found, ids, stats };
}
