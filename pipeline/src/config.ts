/**
 * Operational knobs for the nightly job: batch sizes, pacing, caps.
 * Anything that decides *what* gets in or how it ranks lives in @forklabs/core/scoring instead.
 */
import { CANDIDATE_POOL_CAP, EMBEDDING_MODEL } from "@forklabs/core";

export const config = {
  pool: {
    cap: CANDIDATE_POOL_CAP,
    /** Re-read commit history of pool members this often (in between, search sightings count). */
    reverifyAfterDays: 30,
    /** Turned-away repos aren't re-checked for this long. */
    recheckRejectedAfterDays: 14,
  },
  /** Show HN posts that link to a GitHub repo (HN Algolia API: free, no key). */
  showHn: {
    lookbackDays: 90,
    /** Algolia returns at most 1,000 hits per query, so the lookback is read in windows. */
    windowDays: 2,
    /** GitHub REST lookups per run for Show HN repos we don't know yet. */
    maxLookups: 600,
  },
  search: {
    minStars: 5,
    perPage: 100,
    /** GitHub returns at most this many results per search query; bigger windows get split. */
    maxResultsPerQuery: 1000,
    /** Search API allows 30 requests/minute for a token. */
    minIntervalMs: 2_100,
    initialWindowMinutes: 30,
    /** Stop discovery this long before "now" so GitHub's index has caught up. */
    settleMinutes: 10,
  },
  /**
   * Flags + stars + top-level files, for pool members seen tonight. One request at a time:
   * parallel heavy queries trip GitHub's secondary rate limit (5-minute waits).
   */
  screen: { batchSize: 25, concurrency: 1, budgetMinutes: 40 },
  /**
   * Commit history: ~0.2 s of GitHub server time per repo, and GraphQL server time is itself
   * rate-limited, so one stream of small batches under a nightly time budget.
   */
  history: { batchSize: 10, commitsToScan: 30, budgetMinutes: 60 },
  stars: { batchSize: 100, concurrency: 2 },
  /** Project health (SPEC §6.3): heavy nested query, small sequential batches, refreshed every two weeks. */
  health: { batchSize: 5, budgetMinutes: 20, refreshAfterDays: 14 },
  /** Groq free tier: ~200K tokens/day is the real limit (SPEC §8). Keep headroom. */
  llm: { dailyTokenBudget: 190_000, tokensPerMinute: 5_000, maxOutputTokens: 1_600 },
  /** Contribute mode issues (SPEC §6.4). */
  issues: {
    /** Each user's nearest unseen repos get their issues looked at (feeds the endless Contribute deck). */
    reposPerUser: 100,
    reposPerCall: 5,
    issuesPerRepo: 8,
    scoreBatch: 8,
    bodyChars: 800,
    fetchBudgetMinutes: 10,
  },
  enrich: { batchSize: 20, concurrency: 3 },
  /** saveEvery: vectors are written in chunks this big, so a stopped run keeps its progress. */
  embed: { model: EMBEDDING_MODEL, dtype: "fp32" as const, batchSize: 32, inputChars: 3_000, saveEvery: 640 },
  db: { pageSize: 1_000, writeBatch: 500, repoWriteBatch: 100 },
  /** First run (no previous run recorded) looks back this far. */
  defaultLookbackHours: 24,
} as const;
