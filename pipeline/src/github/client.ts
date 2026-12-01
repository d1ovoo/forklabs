/**
 * Minimal GitHub client: REST search + GraphQL, with rate-limit-aware retries.
 * Only public data is read; the token needs no scopes.
 */
import { githubToken } from "../env";
import { log, sleep } from "../util";

const API = "https://api.github.com";
const MAX_ATTEMPTS = 6;

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function headers(): Record<string, string> {
  return {
    authorization: `Bearer ${githubToken()}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "forklabs-pipeline",
  };
}

/** How long to wait before retrying, based on GitHub's rate-limit headers. Null = don't retry. */
function retryDelayMs(res: Response, attempt: number): number | null {
  const retryAfter = res.headers.get("retry-after");
  if (retryAfter) return Number(retryAfter) * 1000 + 500;
  if (res.headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
    return Math.max(reset - Date.now(), 0) + 1_000;
  }
  if (res.status === 403 || res.status === 429) return 60_000 * attempt; // secondary limit without hints
  if (res.status >= 500) return 2_000 * 2 ** attempt;
  return null;
}

/**
 * `serverErrorAttempts` caps retries on 5xx only. GraphQL 502s mean "query too heavy", so callers
 * would rather get the error quickly and split the batch. Rate-limit waits always retry.
 */
async function request(url: string, init: RequestInit = {}, serverErrorAttempts = MAX_ATTEMPTS): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, headers: { ...headers(), ...(init.headers ?? {}) } });
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS) throw err;
      await sleep(2_000 * 2 ** attempt);
      continue;
    }
    if (res.ok) return res;
    const delay = retryDelayMs(res, attempt);
    const body = await res.text();
    const tooMany = res.status >= 500 ? attempt >= serverErrorAttempts : attempt >= MAX_ATTEMPTS;
    if (delay === null || tooMany) {
      throw new GitHubError(`GitHub ${res.status} for ${url.split("?")[0]}: ${body.slice(0, 300)}`, res.status);
    }
    log("github", `HTTP ${res.status}, retrying in ${Math.round(delay / 1000)}s`, { attempt });
    await sleep(delay);
  }
}

// ── REST search (30 requests/minute) ─────────────────────────────────────────

let lastSearchAt = 0;

export type SearchPage<T> = { total_count: number; incomplete_results: boolean; items: T[] };

export async function searchRepositories<T>(q: string, page: number, perPage: number, minIntervalMs: number) {
  const wait = lastSearchAt + minIntervalMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastSearchAt = Date.now();
  const params = new URLSearchParams({ q, page: String(page), per_page: String(perPage), sort: "updated", order: "desc" });
  const res = await request(`${API}/search/repositories?${params}`);
  return (await res.json()) as SearchPage<T>;
}

// ── GraphQL ──────────────────────────────────────────────────────────────────

export type GraphQLResult<T> = { data: T | null; errors?: { message: string; type?: string; path?: unknown[] }[] };

export let graphqlPointsUsed = 0;

/**
 * Run a GraphQL query. Errors of type NOT_FOUND are expected for deleted repos and returned
 * alongside partial data; anything else without data throws.
 */
export async function graphql<T>(
  query: string,
  variables: Record<string, unknown>,
  opts: { retries?: number } = {},
): Promise<GraphQLResult<T>> {
  const attempts = (opts.retries ?? 1) + 1;
  for (let attempt = 1; ; attempt++) {
    const res = await request(`${API}/graphql`, { method: "POST", body: JSON.stringify({ query, variables }) }, attempts);
    const json = (await res.json()) as GraphQLResult<T & { rateLimit?: { cost: number } }>;
    const cost = json.data?.rateLimit?.cost;
    if (typeof cost === "number") graphqlPointsUsed += cost;

    if (json.data) return json as GraphQLResult<T>;
    const message = json.errors?.map((e) => e.message).join("; ") ?? "no data";
    // "Something went wrong while executing your query" = server-side timeout; callers split the batch.
    if (/timeout|something went wrong/i.test(message) && attempt < attempts) {
      await sleep(3_000 * attempt);
      continue;
    }
    throw new GitHubError(`GraphQL: ${message.slice(0, 300)}`, 200);
  }
}

// ── REST repo lookup (core limit, 5,000/hour) ────────────────────────────────

/** One repo by owner/name, or null when it's gone, private or renamed away. */
export async function getRepo<T>(fullName: string): Promise<T | null> {
  try {
    const res = await request(`${API}/repos/${fullName}`, {}, 3);
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof GitHubError && (err.status === 404 || err.status === 451 || err.status === 403)) return null;
    throw err;
  }
}
