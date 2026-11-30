/**
 * Every scoring weight and formula in forklabs lives in this file (docs/SPEC.md §3, §5, §6).
 * Both `web` and `pipeline` import from here, so there is exactly one place to tune them.
 *
 * Formulas are added alongside the feature that needs them (build order in SPEC §9).
 * The weights the spec already fixes are pinned here now.
 */
import type { SkillLevel } from "./types";

// ── Embeddings ───────────────────────────────────────────────────────────────
/** Same model in pipeline and at query time, or vectors can't be compared. */
export const EMBEDDING_MODEL = "Supabase/gte-small";
export const EMBEDDING_DIMS = 384;

// ── §3 Step 1: interest vector ───────────────────────────────────────────────
/** Rescaled over whichever inputs the user actually gave. */
export const INTEREST_WEIGHTS = { swipe: 0.45, chip: 0.2, text: 0.25, star: 0.1 } as const;
/** v_swipe = mean(yes) − SWIPE_NO_FACTOR · mean(no) */
export const SWIPE_NO_FACTOR = 0.5;
export const SWIPE_ROUND_SIZE = 10;

// ── §3 Step 2: skill levels ──────────────────────────────────────────────────
/** Highest `codebase_knowledge_needed` (1–5) shown for each level. "Want to learn" counts as Learning. */
export const LEVEL_MAX_KNOWLEDGE: Record<SkillLevel, number> = { 1: 2, 2: 3, 3: 5 };
/** At most this many level rows in onboarding, ordered by detected usage. */
export const MAX_LEVEL_ROWS = 6;

// ── §5: candidate pool ───────────────────────────────────────────────────────
export const CANDIDATE_POOL_CAP = 30_000;
/** "Small and alive" entry rule: early projects get in through this door. */
export const SMALL_AND_ALIVE = { minPushDays30d: 3, minStars: 5 } as const;
/** "Popular" entry rule: stars gained per 30 days. */
export const POPULAR_MIN_STARS_PER_30D = 50;
/** A README shorter than this after cleaning counts as "no README". */
export const README_MIN_CHARS = 200;

/**
 * Star velocity. GitHub no longer exposes when each star happened, so velocity comes from
 * the pipeline's own nightly star-count snapshots once they span at least this many days.
 */
export const VELOCITY_MIN_HISTORY_DAYS = 7;
/** Keep this many days of snapshots. */
export const STAR_HISTORY_DAYS = 31;
/** Before snapshots exist, young repos use stars ÷ age as a proxy. Older repos get null (unknown). */
export const VELOCITY_PROXY_MAX_AGE_DAYS = 90;

/** Ranking used only to decide who stays in the capped pool. Each term is scaled to 0–1. */
export const POOL_PRIORITY_WEIGHTS = { pushDays: 0.35, stars: 0.25, velocity: 0.25, readme: 0.15 } as const;
/** Push days at or above this count as fully active. */
export const POOL_PUSH_DAYS_FULL = 20;
/** Existing pool members get this bonus when trimming to the cap, so near-ties don't churn embeddings. */
export const POOL_INCUMBENT_BONUS = 0.02;

const DAY_MS = 86_400_000;
const daysBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / DAY_MS;

/**
 * Stars gained per 30 days, or null when there isn't enough evidence.
 * `days` are ISO dates (YYYY-MM-DD), oldest first, parallel to `counts`.
 */
export function starVelocity30d(input: {
  days: readonly string[];
  counts: readonly number[];
  stars: number;
  createdAt: Date;
  now: Date;
}): number | null {
  const { days, counts, stars, createdAt, now } = input;
  const windowStart = now.getTime() - 30 * DAY_MS;

  // Oldest snapshot inside the last 30 days.
  let base = -1;
  for (let i = 0; i < days.length; i++) {
    if (new Date(`${days[i]}T00:00:00Z`).getTime() >= windowStart) {
      base = i;
      break;
    }
  }
  if (base >= 0) {
    const span = daysBetween(new Date(`${days[base]}T00:00:00Z`), now);
    if (span >= VELOCITY_MIN_HISTORY_DAYS) {
      return (Math.max(0, stars - counts[base]!) / span) * 30;
    }
  }

  const age = daysBetween(createdAt, now);
  if (age <= VELOCITY_PROXY_MAX_AGE_DAYS) {
    return (stars / Math.max(age, VELOCITY_MIN_HISTORY_DAYS)) * 30;
  }
  return null;
}

/** Which door (SPEC §5) a repo qualifies through, or null if neither. README/junk checks happen elsewhere. */
export function poolDoor(r: { stars: number; pushDays30d: number; velocity30d: number | null }): "popular" | "small_alive" | null {
  if (r.velocity30d !== null && r.velocity30d >= POPULAR_MIN_STARS_PER_30D) return "popular";
  if (r.stars >= SMALL_AND_ALIVE.minStars && r.pushDays30d >= SMALL_AND_ALIVE.minPushDays30d) return "small_alive";
  return null;
}

/** 0–1 ranking for the capped pool. Not a recommendation score: it never reaches the feed. */
export function poolPriority(r: {
  stars: number;
  pushDays30d: number;
  velocity30d: number | null;
  readmeBytes: number;
}): number {
  const w = POOL_PRIORITY_WEIGHTS;
  const push = Math.min(r.pushDays30d, POOL_PUSH_DAYS_FULL) / POOL_PUSH_DAYS_FULL;
  const stars = Math.min(Math.log10(1 + Math.max(r.stars, 0)) / 4, 1); // 10k stars → 1
  const velocity = r.velocity30d === null ? 0 : Math.min(Math.log10(1 + Math.max(r.velocity30d, 0)) / 3, 1); // 1k/30d → 1
  const readme = Math.min(r.readmeBytes / 4000, 1);
  return w.pushDays * push + w.stars * stars + w.velocity * velocity + w.readme * readme;
}

/**
 * Order in which newly found repos get the rate-limited commit-history check (SPEC §5).
 * Search metadata only. Young repos get a boost so early projects aren't starved by big ones.
 */
export const DISCOVERY_PRIOR_WEIGHTS = { stars: 0.45, description: 0.15, topics: 0.1, license: 0.1, young: 0.2 } as const;

export function discoveryPrior(r: { stars: number; hasDescription: boolean; topicCount: number; hasLicense: boolean; createdAt: Date; now: Date }): number {
  const w = DISCOVERY_PRIOR_WEIGHTS;
  return (
    w.stars * Math.min(Math.log10(1 + Math.max(r.stars, 0)) / 4, 1) +
    w.description * (r.hasDescription ? 1 : 0) +
    w.topics * Math.min(r.topicCount / 3, 1) +
    w.license * (r.hasLicense ? 1 : 0) +
    w.young * (isEarlyByAge(r.createdAt, r.now) ? 1 : 0)
  );
}

/** Age-based part of the Early project rule (SPEC §6.3). The outside-interaction part lands with health metrics. */
export function isEarlyByAge(createdAt: Date, now: Date): boolean {
  return daysBetween(createdAt, now) < EARLY_PROJECT_MAX_AGE_DAYS;
}

// ── §6.2: skill match ────────────────────────────────────────────────────────
export const SKILL_MATCH = { confirmed: 1, learning: 0.5, none: 0 } as const;
/** Below this a strongly-matching repo is shown only occasionally, as a Stretch card. */
export const STRETCH_SKILL_THRESHOLD = 0.3;

// ── §6.3: project health ─────────────────────────────────────────────────────
/** metric_shrunk = (k·prior + n·observed) / (k + n). Missing evidence is not negative evidence. */
export const HEALTH_PRIOR = 0.5;
export const HEALTH_PRIOR_STRENGTH = 5;
export const EARLY_PROJECT_MAX_AGE_DAYS = 120;
export const EARLY_PROJECT_MIN_OUTSIDE_INTERACTIONS = 5;

// ── §6.4: issue scoring ──────────────────────────────────────────────────────
export const ISSUES_PER_LLM_CALL = { min: 5, max: 10 } as const;
export const ISSUE_BODY_CHARS = 800;
export const ISSUE_STALE_DAYS = 365;

// ── §6.5: final ranking ──────────────────────────────────────────────────────
export const USE_MODE_WEIGHTS = { interest: 0.6, quality: 0.25, freshness: 0.15 } as const;
export const CONTRIBUTE_INTEREST_EXPONENT = 0.7;
export const MMR_LAMBDA = 0.7;
export const MMR_DIVERSIFY_TOP = 20;
export const CARDS_PER_DAY = 20;
/** Precomputed per user and mode into feed_cache. */
export const FEED_CACHE_SIZE = 100;

// ── §6.6: feedback ───────────────────────────────────────────────────────────
/** Rocchio: v ← normalize(v + saved·mean(saved) − dismissed·mean(dismissed)) */
export const ROCCHIO = { saved: 0.1, dismissed: 0.05 } as const;
/** "Too hard" reports or above-level saves before suggesting a level change. Never applied automatically. */
export const LEVEL_SUGGESTION_THRESHOLD = 3;
