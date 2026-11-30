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
