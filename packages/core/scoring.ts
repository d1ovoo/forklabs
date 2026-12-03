/**
 * Every scoring weight and formula in forklabs lives in this file (docs/SPEC.md §3, §5, §6).
 * Both `web` and `pipeline` import from here, so there is exactly one place to tune them.
 *
 * Formulas are added alongside the feature that needs them (build order in SPEC §9).
 * The weights the spec already fixes are pinned here now.
 */
import type { SkillLevel } from "./types";
import { cosine, mean, normalize, weightedSum, type Vec } from "./vector";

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
/** Repos posted as a Show HN keep their pool seat over near-ties: small and active is what we want. */
export const SHOW_HN_POOL_BONUS = 0.1;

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
 * Only ~13k of the night's new finds fit in the budget, and the rest aren't queued anywhere: they
 * come back only when they're pushed again (discovery follows pushes), so the long tail ages out
 * by itself. The budget goes to the finds most likely to win a seat in the capped pool: the parts
 * of poolPriority that search metadata already gives exactly (stars, and star velocity for repos
 * under 90 days old, which the pool also derives from age), plus small nudges for the metadata
 * that tends to come with a real README. Push days and README size are only known after the check.
 */
export const HISTORY_METADATA_WEIGHTS = { description: 0.02, topics: 0.01, license: 0.01 } as const;

export function historyPriority(r: {
  stars: number;
  createdAt: Date;
  hasDescription: boolean;
  topicCount: number;
  hasLicense: boolean;
  onShowHn: boolean;
  now: Date;
}): number {
  const velocity = starVelocity30d({ days: [], counts: [], stars: r.stars, createdAt: r.createdAt, now: r.now });
  const known = poolPriority({ stars: r.stars, pushDays30d: 0, velocity30d: velocity, readmeBytes: 0 });
  const w = HISTORY_METADATA_WEIGHTS;
  const meta = w.description * (r.hasDescription ? 1 : 0) + w.topics * Math.min(r.topicCount / 3, 1) + w.license * (r.hasLicense ? 1 : 0);
  return known + meta + (r.onShowHn ? 1 : 0); // Show HN finds always go first
}

/**
 * The Early project badge is for genuinely new, small projects. Tightened twice from user feedback:
 * first a 46k-star repo got it, then "< 1,000 stars, < 120 days" covered half the pool and "< 300, < 60" a third
 * (the pool leans young because discovery follows recent pushes). Now ~15%.
 */
export const EARLY_PROJECT_MAX_STARS = 150;
export const EARLY_BADGE_MAX_AGE_DAYS = 30;

/**
 * Early project (SPEC §6.3): still small, and either young or with few outside contributors so far.
 * `nOutside` is unknown until health has been computed.
 */
export function isEarly(createdAt: Date, stars: number, now: Date, nOutside?: number): boolean {
  if (stars >= EARLY_PROJECT_MAX_STARS) return false;
  return daysBetween(createdAt, now) < EARLY_BADGE_MAX_AGE_DAYS || (nOutside !== undefined && nOutside < EARLY_PROJECT_MIN_OUTSIDE_INTERACTIONS);
}

// ── §6.3: project health ─────────────────────────────────────────────────────

/** GitHub author associations that mean "can merge": their replies count as the maintainer's. */
export const MAINTAINER_ASSOCIATIONS: ReadonlySet<string> = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
/** Outside issues/PRs older than this are considered. */
export const HEALTH_LOOKBACK_DAYS = 180;
/** An outside item with no maintainer reply after this many hours counts as unanswered (at this value). */
export const RESPONSE_UNANSWERED_H = 336;
/** Outside PRs younger than this aren't judged on review yet. */
export const REVIEW_GRACE_DAYS = 7;
export const HEALTH_WEIGHTS = { activity: 0.25, response: 0.3, review: 0.2, merge: 0.15, approachability: 0.1 } as const;
/** Bonus only: never a penalty when missing (SPEC §6.3). */
export const HEALTH_BONUS = { contributing: 0.03, goodFirstIssues: 0.03 } as const;

export type HealthItem = {
  kind: "pr" | "issue";
  outside: boolean;
  createdAt: Date;
  firstMaintainerReplyAt: Date | null;
  merged: boolean;
  closed: boolean;
};

/** metric_shrunk = (k·prior + n·observed) / (k + n). n = 0 or a null observation gives the prior. */
export function shrink(observed: number | null, n: number): number {
  if (observed === null || n <= 0) return HEALTH_PRIOR;
  return (HEALTH_PRIOR_STRENGTH * HEALTH_PRIOR + n * observed) / (HEALTH_PRIOR_STRENGTH + n);
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** 1 for an instant reply, 0 for two weeks or more, log-scaled in between. */
export function responseScore(hours: number): number {
  return 1 - Math.min(Math.log1p(Math.max(hours, 0)) / Math.log1p(RESPONSE_UNANSWERED_H), 1);
}

export type Health = {
  activity: number;
  responseH: number | null;
  reviewRate: number | null;
  mergeRate: number | null;
  approachability: number;
  nOutside: number;
  score: number;
};

export function computeHealth(input: {
  items: readonly HealthItem[];
  pushDays30d: number;
  mergedPrs30d: number;
  sizeKb: number | null;
  readmeChars: number | null;
  hasContributing: boolean;
  goodFirstIssues: number;
  now: Date;
}): Health {
  const { now } = input;
  const since = now.getTime() - HEALTH_LOOKBACK_DAYS * DAY_MS;
  const outside = input.items.filter((i) => i.outside && i.createdAt.getTime() >= since);

  // Response: answered items at their delay; unanswered ones only once they're old enough to judge.
  const delays: number[] = [];
  for (const i of outside) {
    if (i.firstMaintainerReplyAt) delays.push((i.firstMaintainerReplyAt.getTime() - i.createdAt.getTime()) / 3_600_000);
    else if (now.getTime() - i.createdAt.getTime() > RESPONSE_UNANSWERED_H * 3_600_000) delays.push(RESPONSE_UNANSWERED_H);
  }
  const responseH = median(delays);

  const prs = outside.filter((i) => i.kind === "pr");
  const judged = prs.filter((p) => p.merged || p.closed || now.getTime() - p.createdAt.getTime() > REVIEW_GRACE_DAYS * DAY_MS);
  const reviewRate = judged.length ? judged.filter((p) => p.merged || p.firstMaintainerReplyAt).length / judged.length : null;
  const finished = prs.filter((p) => p.merged || p.closed);
  const mergeRate = finished.length ? finished.filter((p) => p.merged).length / finished.length : null;

  const activity = 0.5 * Math.min(input.pushDays30d / 20, 1) + 0.5 * Math.min(input.mergedPrs30d / 10, 1);
  const size = input.sizeKb === null ? 0.5 : 1 - Math.min(Math.log10(1 + input.sizeKb) / 6, 1);
  const approachability = 0.5 * size + 0.5 * Math.min((input.readmeChars ?? 0) / README_COMPLETE_CHARS, 1);

  const response = shrink(responseH === null ? null : responseScore(responseH), delays.length);
  const nOutside = outside.length;
  let score: number;
  if (nOutside < EARLY_PROJECT_MIN_OUTSIDE_INTERACTIONS) {
    // Early project: contributor stats would be noise, so they're left out (SPEC §6.3).
    score = (activity + response + approachability) / 3;
  } else {
    const w = HEALTH_WEIGHTS;
    score =
      w.activity * activity +
      w.response * response +
      w.review * shrink(reviewRate, judged.length) +
      w.merge * shrink(mergeRate, finished.length) +
      w.approachability * approachability;
  }
  score += (input.hasContributing ? HEALTH_BONUS.contributing : 0) + (input.goodFirstIssues > 0 ? HEALTH_BONUS.goodFirstIssues : 0);
  return { activity, responseH, reviewRate, mergeRate, approachability, nOutside, score: Math.min(1, Math.max(0, score)) };
}

/** Age-only test, for the discovery prior (a young repo with many stars still deserves a quick look). */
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
/**
 * The feed is endless: each day the best FEED_CACHE_SIZE candidates are ranked once (ids only, in
 * feed_cache) and the swipe deck loads them FEED_PAGE_SIZE at a time.
 */
export const FEED_CACHE_SIZE = 200;
export const FEED_PAGE_SIZE = 8;

/**
 * Show HN repos (small, active, asking for feedback) get a small nudge, not a takeover.
 * Use: added to the score. Contribute: multiplies it.
 */
export const SHOW_HN_USE_BOOST = 0.05;
export const SHOW_HN_CONTRIBUTE_FACTOR = 1.15;

export function withShowHn(score: number, mode: "use" | "contribute", onShowHn: boolean): number {
  if (!onShowHn) return score;
  return mode === "use" ? score + SHOW_HN_USE_BOOST : score * SHOW_HN_CONTRIBUTE_FACTOR;
}

// ── §6.6: feedback ───────────────────────────────────────────────────────────
/** Rocchio: v ← normalize(v + saved·mean(saved) − dismissed·mean(dismissed)) */
export const ROCCHIO = { saved: 0.1, dismissed: 0.05 } as const;
/** "Too hard" reports or above-level saves before suggesting a level change. Never applied automatically. */
export const LEVEL_SUGGESTION_THRESHOLD = 3;
/** "Contributed / opened PR" is the strongest positive signal. */
export const ROCCHIO_CONTRIBUTED = 0.2;
/** "Not my topic" also pushes away from the user's chip nearest that repo. */
export const ROCCHIO_TOPIC_DISLIKE = 0.05;
/** Each "Wrong language" answer multiplies that language's repos' scores by this. */
export const LANGUAGE_DISLIKE_FACTOR = 0.85;
/** After this many "Looks inactive" answers, repos without a push in 30 days are left out. */
export const INACTIVE_DISLIKE_THRESHOLD = 2;

export type FeedbackSignal = { action: "save" | "dismiss" | "contributed"; embedding: Vec; topicDislike?: Vec | null };

/**
 * Rocchio (SPEC §6.6): v ← normalize(v + 0.1·saved − 0.05·dismissed), one feedback at a time in order,
 * so a long history can't swing the vector in one jump. Returns null if there's nothing to start from.
 */
export function rocchio(start: Vec | null, signals: readonly FeedbackSignal[]): number[] | null {
  let v: number[] | null = start ? [...start] : null;
  for (const s of signals) {
    const w = s.action === "save" ? ROCCHIO.saved : s.action === "contributed" ? ROCCHIO_CONTRIBUTED : -ROCCHIO.dismissed;
    const base: number[] = v ?? new Array<number>(s.embedding.length).fill(0);
    v = normalize(weightedSum([[base, 1], [s.embedding, w], [s.topicDislike ?? null, -ROCCHIO_TOPIC_DISLIKE]])!);
  }
  return v;
}

export function languageDislikeFactor(language: string | null, dislikes: Readonly<Record<string, number>>): number {
  if (!language) return 1;
  return Math.pow(LANGUAGE_DISLIKE_FACTOR, dislikes[language] ?? 0);
}

export type LevelSuggestion = { skill: string; from: SkillLevel; to: SkillLevel };

/** "Too hard" answers ≥ 3 for a skill → suggest one level lower. Never applied automatically (SPEC §3). */
export function levelSuggestions(
  tooHard: ReadonlyMap<string, number>,
  levels: ReadonlyMap<string, SkillLevel>,
  dismissed: ReadonlySet<string> = new Set(),
): LevelSuggestion[] {
  const out: LevelSuggestion[] = [];
  for (const [skill, n] of tooHard) {
    const from = levels.get(skill.toLowerCase());
    if (!from || from === 1 || n < LEVEL_SUGGESTION_THRESHOLD) continue;
    const to = (from - 1) as SkillLevel;
    if (dismissed.has(`${skill.toLowerCase()}:${to}`)) continue;
    out.push({ skill, from, to });
  }
  return out;
}

// ── §3 Step 1: interest vector ───────────────────────────────────────────────

/**
 * v_interest = normalize( w_chip·mean(chips) + w_swipe·(mean(yes) − 0.5·mean(no)) + w_text·text + w_star·mean(starred) ),
 * with the weights rescaled over whichever inputs the user actually gave. Null if they gave none.
 */
export function interestVector(input: {
  chips: readonly Vec[];
  swipeYes: readonly Vec[];
  swipeNo: readonly Vec[];
  text: Vec | null;
  starred: readonly Vec[];
}): number[] | null {
  const w = INTEREST_WEIGHTS;
  const yes = mean(input.swipeYes);
  const no = mean(input.swipeNo);
  const swipe = yes || no ? weightedSum([[yes, 1], [no, -SWIPE_NO_FACTOR]]) : null;
  const parts: [Vec | null, number][] = [
    [mean(input.chips), w.chip],
    [swipe, w.swipe],
    [input.text, w.text],
    [mean(input.starred), w.star],
  ];
  const present = parts.filter(([v]) => v !== null);
  if (present.length === 0) return null;
  const total = present.reduce((s, [, x]) => s + x, 0);
  const sum = weightedSum(present.map(([v, x]) => [v, x / total]));
  return sum ? normalize(sum) : null;
}

// ── §6.5: diversity (MMR) ────────────────────────────────────────────────────

/**
 * Maximal marginal relevance: pick `k` items that are relevant but not near-copies of each other.
 * score = λ·relevance(item) − (1−λ)·max sim(item, already picked). Relevance is the caller's:
 * similarity to a query for the swipe deck, the final ranking score for the feed.
 */
export function mmr<T extends { embedding: Vec }>(items: readonly T[], relevance: (item: T) => number, k: number, lambda = MMR_LAMBDA): T[] {
  const picked: T[] = [];
  const rest = [...items];
  const rel = new Map(rest.map((it) => [it, relevance(it)]));
  while (picked.length < k && rest.length > 0) {
    let best = 0;
    let bestScore = -Infinity;
    rest.forEach((it, i) => {
      const redundancy = picked.length ? Math.max(...picked.map((p) => cosine(p.embedding, it.embedding))) : 0;
      const score = lambda * rel.get(it)! - (1 - lambda) * redundancy;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    picked.push(rest.splice(best, 1)[0]!);
  }
  return picked;
}

/** A repo counts as matching one of the user's topic chips above this cosine (for the "why" line). */
export const TOPIC_MATCH_COSINE = 0.8;

// ── §3 Step 2: detected stack ────────────────────────────────────────────────

/** A repo's language bytes count less the longer ago it was pushed (half-life in months). */
export const STACK_RECENCY_HALF_LIFE_MONTHS = 12;
/** Languages below this share of the weighted total are dropped as noise. */
export const STACK_MIN_SHARE = 0.03;

export function detectedStack(
  repos: readonly { languages: Record<string, number>; pushedAt: Date }[],
  now: Date,
  ignore: ReadonlySet<string> = new Set(),
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const r of repos) {
    const months = Math.max(0, (now.getTime() - r.pushedAt.getTime()) / (30 * 86_400_000));
    const decay = 0.5 ** (months / STACK_RECENCY_HALF_LIFE_MONTHS);
    for (const [lang, bytes] of Object.entries(r.languages)) {
      if (ignore.has(lang)) continue;
      totals[lang] = (totals[lang] ?? 0) + bytes * decay;
    }
  }
  const sum = Object.values(totals).reduce((a, b) => a + b, 0);
  if (sum === 0) return {};
  return Object.fromEntries(
    Object.entries(totals)
      .map(([k, v]) => [k, v / sum] as const)
      .filter(([, share]) => share >= STACK_MIN_SHARE)
      .sort((a, b) => b[1] - a[1])
      .map(([k, share]) => [k, Math.round(share * 1000) / 1000]),
  );
}

// ── §6.5: Use-mode ranking ───────────────────────────────────────────────────

/** gte-small cosines between a taste vector and READMEs cluster in a narrow band; map it to 0–1. */
export const INTEREST_COSINE_RANGE = { low: 0.72, high: 0.9 } as const;
/** Freshness halves every this many days since the last push. */
export const FRESHNESS_HALF_LIFE_DAYS = 14;
/** README this long (cleaned chars) counts as complete. */
export const README_COMPLETE_CHARS = 3000;
/** Velocity unknown (older repo, snapshots not yet a week old): neutral-low, not zero. */
export const QUALITY_UNKNOWN_VELOCITY = 0.3;

export function interestScore(cos: number): number {
  const { low, high } = INTEREST_COSINE_RANGE;
  return Math.min(1, Math.max(0, (cos - low) / (high - low)));
}

/** quality = normalised log star velocity + README completeness (SPEC §6.5), each half. */
export function qualityScore(r: { velocity30d: number | null; readmeChars: number | null }): number {
  const v = r.velocity30d === null ? QUALITY_UNKNOWN_VELOCITY : Math.min(Math.log10(1 + Math.max(r.velocity30d, 0)) / 3, 1);
  const readme = Math.min((r.readmeChars ?? 0) / README_COMPLETE_CHARS, 1);
  return 0.5 * v + 0.5 * readme;
}

export function freshnessScore(pushedAt: Date | null, now: Date): number {
  if (!pushedAt) return 0;
  const days = Math.max(0, (now.getTime() - pushedAt.getTime()) / 86_400_000);
  return 0.5 ** (days / FRESHNESS_HALF_LIFE_DAYS);
}

/** Discovery setting: how hard very popular repos are pushed down. "balanced" is the default. */
export const DISCOVERY_PENALTY = { popular: 0, balanced: 0.12, niche: 0.3 } as const;
export type Discovery = keyof typeof DISCOVERY_PENALTY;

/** Subtracted from the Use score: w · popularity, popularity = log10(1+stars)/5 capped at 1 (100k stars → 1). */
export function popularityPenalty(stars: number, discovery: Discovery): number {
  return DISCOVERY_PENALTY[discovery] * Math.min(Math.log10(1 + Math.max(stars, 0)) / 5, 1);
}

// ── §6.4: issues ─────────────────────────────────────────────────────────────

/** issue_score = mean(scope_small, clarity, 6 − codebase_knowledge_needed) / 5, scope_small = 6 − scope. */
export function issueScore(i: { scope: number; clarity: number; knowledgeNeeded: number }): number {
  return ((6 - i.scope) + i.clarity + (6 - i.knowledgeNeeded)) / 3 / 5;
}

/** Issues at the user's level (knowledge within this of their max) rank slightly above easier ones. */
export const LEVEL_FIT_BONUS = 0.08;

/** The user's level for an issue: its first skill the user has, else the repo's main language. Null = none. */
export function levelForIssue(
  issueSkills: readonly string[],
  repoLanguage: string | null,
  userLevels: ReadonlyMap<string, SkillLevel>,
): SkillLevel | null {
  for (const s of issueSkills) {
    const l = userLevels.get(s.toLowerCase());
    if (l) return l;
  }
  return repoLanguage ? (userLevels.get(repoLanguage.toLowerCase()) ?? null) : null;
}

/** Whether an issue fits the level, and its rank among the visible ones (null = hidden). */
export function rankIssue(score: number, knowledgeNeeded: number, level: SkillLevel | null): number | null {
  const max = LEVEL_MAX_KNOWLEDGE[level ?? 1];
  if (knowledgeNeeded > max) return null;
  return score + (knowledgeNeeded >= max - 1 ? LEVEL_FIT_BONUS : 0);
}

// ── §6.2 + §6.5: Contribute mode ─────────────────────────────────────────────

/** Repos the user can barely write in still show now and then, labelled Stretch. */
export const STRETCH_FLOOR = 0.15;

/** skill = Σ share(lang in repo) · s(lang); s = 1 confirmed, 0.5 learning, 0 otherwise. */
export function skillMatch(
  repoLangs: Record<string, number> | null,
  primary: string | null,
  userSkills: ReadonlyMap<string, "confirmed" | "learning">,
): number {
  const shares = repoLangs && Object.keys(repoLangs).length ? repoLangs : primary ? { [primary]: 1 } : {};
  let total = 0;
  for (const [lang, share] of Object.entries(shares)) {
    const kind = userSkills.get(lang.toLowerCase());
    total += share * (kind === "confirmed" ? SKILL_MATCH.confirmed : kind === "learning" ? SKILL_MATCH.learning : SKILL_MATCH.none);
  }
  return Math.min(1, total);
}

/** score = interest^0.7 · max(skill, stretch_floor) · health · best_issue_score */
export function contributeScore(p: { interest: number; skill: number; health: number; bestIssue: number }): number {
  return Math.pow(Math.max(p.interest, 0), CONTRIBUTE_INTEREST_EXPONENT) * Math.max(p.skill, STRETCH_FLOOR) * p.health * p.bestIssue;
}

/** score = 0.6·interest + 0.25·quality + 0.15·freshness */
export function useModeScore(parts: { interest: number; quality: number; freshness: number }): number {
  const w = USE_MODE_WEIGHTS;
  return w.interest * parts.interest + w.quality * parts.quality + w.freshness * parts.freshness;
}
