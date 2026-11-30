/**
 * Discovery (SPEC §5, step 1–2): every public repo with ≥5 stars pushed inside a time window.
 *
 * GitHub's search returns at most 1,000 results per query, so the window is split into
 * time slices small enough to stay under that cap. ~34k repos are pushed on a typical day,
 * which is ~370 search requests, ~13 minutes at the 30 requests/minute limit.
 */
import { config } from "../config";
import { log } from "../util";
import { searchRepositories } from "./client";

/** The subset of a search result we use. Search already tells us enough to pre-filter cheaply. */
export type SearchRepo = {
  id: number;
  node_id: string;
  full_name: string;
  name: string;
  owner: { login: string; type: string };
  description: string | null;
  homepage: string | null;
  language: string | null;
  topics: string[];
  license: { spdx_id: string | null } | null;
  stargazers_count: number;
  size: number;
  fork: boolean;
  archived: boolean;
  is_template: boolean;
  mirror_url: string | null;
  created_at: string;
  pushed_at: string;
};

const { minStars, perPage, maxResultsPerQuery, minIntervalMs, initialWindowMinutes } = config.search;
const MIN_WINDOW_MS = 60_000;

const fmt = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
export const buildQuery = (from: Date, until: Date) =>
  `stars:>=${minStars} fork:false archived:false mirror:false template:false is:public pushed:${fmt(from)}..${fmt(until)}`;

/** Split [from, until) into initial slices; slices that turn out too big are halved on the fly. */
export function initialSlices(from: Date, until: Date, minutes = initialWindowMinutes): [Date, Date][] {
  const out: [Date, Date][] = [];
  const step = minutes * 60_000;
  for (let t = from.getTime(); t < until.getTime(); t += step) {
    out.push([new Date(t), new Date(Math.min(t + step, until.getTime()))]);
  }
  return out;
}

export type DiscoverStats = { requests: number; slices: number; splits: number; truncated: number };

export async function discoverPushedRepos(
  from: Date,
  until: Date,
  opts: { maxRepos?: number } = {},
): Promise<{ repos: Map<number, SearchRepo>; stats: DiscoverStats }> {
  const repos = new Map<number, SearchRepo>();
  const stats: DiscoverStats = { requests: 0, slices: 0, splits: 0, truncated: 0 };
  // Newest first, so a capped (test) run gets the freshest repos.
  const queue = initialSlices(from, until).reverse();
  const max = opts.maxRepos ?? Infinity;

  while (queue.length > 0 && repos.size < max) {
    const [a, b] = queue.shift()!;
    // Search's pushed: range is inclusive on both ends; shave a second so slices don't overlap.
    const q = buildQuery(a, new Date(b.getTime() - 1_000));
    const first = await searchRepositories<SearchRepo>(q, 1, perPage, minIntervalMs);
    stats.requests++;

    if (first.total_count > maxResultsPerQuery && b.getTime() - a.getTime() > MIN_WINDOW_MS) {
      const mid = new Date(Math.floor((a.getTime() + b.getTime()) / 2 / 1000) * 1000);
      queue.unshift([mid, b], [a, mid]);
      stats.splits++;
      continue;
    }
    if (first.total_count > maxResultsPerQuery) stats.truncated += first.total_count - maxResultsPerQuery;

    stats.slices++;
    for (const r of first.items) repos.set(r.id, r);
    const pages = Math.ceil(Math.min(first.total_count, maxResultsPerQuery) / perPage);
    for (let page = 2; page <= pages && repos.size < max; page++) {
      const res = await searchRepositories<SearchRepo>(q, page, perPage, minIntervalMs);
      stats.requests++;
      for (const r of res.items) repos.set(r.id, r);
    }
    if (stats.slices % 10 === 0) log("discover", `${repos.size} repos so far`, { ...stats, remainingSlices: queue.length });
  }

  return { repos, stats };
}
