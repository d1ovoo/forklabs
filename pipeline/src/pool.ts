/**
 * Candidate pool decisions (SPEC §5 step 2). Pure functions: no I/O, so they're easy to test.
 * Formulas and thresholds come from @forklabs/core/scoring.
 */
import {
  POOL_INCUMBENT_BONUS,
  SHOW_HN_POOL_BONUS,
  STAR_HISTORY_DAYS,
  isEarly,
  poolDoor,
  poolPriority,
  starVelocity30d,
} from "@forklabs/core";
import type { JunkVerdict } from "./filters";
import type { SearchRepo } from "./github/search";
import type { Activity, Screened } from "./github/verify";
import { isoDay } from "./util";

/** A row of public.repos as the pipeline reads and writes it (embedding handled separately). */
export type RepoRow = {
  id: number;
  node_id: string;
  full_name: string;
  description: string | null;
  homepage: string | null;
  primary_lang: string | null;
  langs: Record<string, number> | null;
  topics: string[];
  license: string | null;
  owner_type: string | null;
  stars: number;
  star_days: string[];
  star_counts: number[];
  star_velocity_30d: number | null;
  push_dates: string[];
  push_days_30d: number;
  commits_30d: number;
  size_kb: number | null;
  created_at: string;
  pushed_at: string | null;
  is_early: boolean;
  pool_door: "popular" | "small_alive";
  pool_priority: number;
  review_flag: string | null;
  content_lang: string | null;
  readme_path: string | null;
  readme_hash: string | null;
  readme_bytes: number | null;
  readme_chars: number | null;
  embedded_at: string | null;
  verified_at: string;
};

const DAY_MS = 86_400_000;
const PUSH_WINDOW_DAYS = 30;

/** Record today's star count; one entry per day, oldest dropped past the history window. */
export function appendStarSnapshot(days: readonly string[], counts: readonly number[], today: string, stars: number) {
  const d = [...days];
  const c = [...counts];
  if (d[d.length - 1] === today) {
    c[c.length - 1] = stars;
  } else {
    d.push(today);
    c.push(stars);
  }
  const cutoff = new Date(`${today}T00:00:00Z`).getTime() - STAR_HISTORY_DAYS * DAY_MS;
  while (d.length > 0 && new Date(`${d[0]}T00:00:00Z`).getTime() < cutoff) {
    d.shift();
    c.shift();
  }
  return { star_days: d, star_counts: c };
}

/** Union of push days, limited to the last 30 days, oldest first. */
export function mergePushDates(now: Date, ...sources: readonly (readonly string[])[]): string[] {
  const cutoff = isoDay(new Date(now.getTime() - PUSH_WINDOW_DAYS * DAY_MS));
  const all = new Set<string>();
  for (const s of sources) for (const d of s) if (d >= cutoff && d <= isoDay(now)) all.add(d);
  return [...all].sort();
}

/** The day search saw a push, if the sighting is recent. */
const sighting = (pushedAt: string | null | undefined) => (pushedAt ? [pushedAt.slice(0, 10)] : []);

export type Decision = { keep: true; row: RepoRow; readmeChanged: boolean } | { keep: false; reason: string };

/**
 * Decide whether a repo belongs in the pool, and build its row.
 * - `screen`   tonight's flags, stars and README (required)
 * - `activity` commit history, when it was read tonight; otherwise the existing push dates count
 * - `search`   tonight's search hit (fresh metadata + a push sighting), may be null
 * - `existing` the current pool row, may be null
 */
export function decide(input: {
  screen: Screened;
  activity: Activity | null;
  search: SearchRepo | null;
  existing: RepoRow | null;
  junk: JunkVerdict;
  now: Date;
}): Decision {
  const { screen: v, activity, search: s, existing: e, junk, now } = input;
  if (v.disqualified) return { keep: false, reason: v.disqualified };
  if (junk.verdict === "junk") return { keep: false, reason: junk.reason };
  if (!v.readme) return { keep: false, reason: "no README" };
  if (!activity && !e) return { keep: false, reason: "activity not checked yet" };

  const createdAt = s?.created_at ?? e?.created_at;
  if (!createdAt) return { keep: false, reason: "unknown creation date" };

  const pushDates = mergePushDates(now, activity?.pushDates ?? e?.push_dates ?? [], sighting(s?.pushed_at));
  const snap = appendStarSnapshot(e?.star_days ?? [], e?.star_counts ?? [], isoDay(now), v.stars);
  const velocity = starVelocity30d({ days: snap.star_days, counts: snap.star_counts, stars: v.stars, createdAt: new Date(createdAt), now });
  const door = poolDoor({ stars: v.stars, pushDays30d: pushDates.length, velocity30d: velocity });
  if (!door) return { keep: false, reason: "not popular, not active enough" };

  const readmeChanged = !e || e.readme_hash !== v.readme.oid || !e.embedded_at;
  const row: RepoRow = {
    id: v.id,
    node_id: v.nodeId,
    full_name: v.fullName,
    description: s ? s.description : (e?.description ?? null),
    homepage: s ? s.homepage || null : (e?.homepage ?? null),
    primary_lang: s ? s.language : (e?.primary_lang ?? null),
    langs: e?.langs ?? null,
    topics: s ? s.topics : (e?.topics ?? []),
    license: s ? (s.license?.spdx_id ?? null) : (e?.license ?? null),
    owner_type: s ? s.owner.type : (e?.owner_type ?? null),
    stars: v.stars,
    ...snap,
    star_velocity_30d: round1(velocity),
    push_dates: pushDates,
    push_days_30d: pushDates.length,
    commits_30d: activity?.commits30d ?? e?.commits_30d ?? 0,
    size_kb: s ? s.size : (e?.size_kb ?? null),
    created_at: createdAt,
    pushed_at: v.pushedAt ?? s?.pushed_at ?? e?.pushed_at ?? null,
    is_early: isEarly(new Date(createdAt), v.stars, now),
    pool_door: door,
    pool_priority: poolPriority({ stars: v.stars, pushDays30d: pushDates.length, velocity30d: velocity, readmeBytes: v.readme.bytes }),
    review_flag: junk.verdict === "unclear" ? "unclear" : null,
    content_lang: readmeChanged ? null : (e?.content_lang ?? null),
    readme_path: v.readme.path,
    readme_hash: v.readme.oid,
    readme_bytes: v.readme.bytes,
    readme_chars: readmeChanged ? null : (e?.readme_chars ?? null),
    embedded_at: readmeChanged ? null : (e?.embedded_at ?? null),
    // verified_at = last commit-history read
    verified_at: activity ? now.toISOString() : e!.verified_at,
  };
  return { keep: true, row, readmeChanged };
}

/**
 * Upkeep for a pool member nothing else looked at tonight: new star snapshot, push days age out.
 * Returns null when it no longer qualifies.
 */
export function upkeep(e: RepoRow, stars: number, now: Date): RepoRow | null {
  const snap = appendStarSnapshot(e.star_days, e.star_counts, isoDay(now), stars);
  const velocity = starVelocity30d({ days: snap.star_days, counts: snap.star_counts, stars, createdAt: new Date(e.created_at), now });
  const pushDates = mergePushDates(now, e.push_dates);
  const door = poolDoor({ stars, pushDays30d: pushDates.length, velocity30d: velocity });
  if (!door) return null;
  return {
    ...e,
    stars,
    ...snap,
    star_velocity_30d: round1(velocity),
    push_dates: pushDates,
    push_days_30d: pushDates.length,
    is_early: isEarly(new Date(e.created_at), stars, now),
    pool_door: door,
    pool_priority: poolPriority({ stars, pushDays30d: pushDates.length, velocity30d: velocity, readmeBytes: e.readme_bytes ?? 0 }),
  };
}

/**
 * Keep the top `cap` by priority. Incumbents get a small bonus so near-ties don't churn embeddings;
 * Show HN repos get one so they keep their seat.
 */
export function trimToCap(rows: RepoRow[], incumbents: ReadonlySet<number>, cap: number, showHn: ReadonlySet<number> = new Set()) {
  const ranked = rows
    .map((r) => ({ r, score: r.pool_priority + (incumbents.has(r.id) ? POOL_INCUMBENT_BONUS : 0) + (showHn.has(r.id) ? SHOW_HN_POOL_BONUS : 0) }))
    .sort((a, b) => b.score - a.score || a.r.id - b.r.id);
  return { keep: ranked.slice(0, cap).map((x) => x.r), drop: ranked.slice(cap).map((x) => x.r) };
}

const round1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
