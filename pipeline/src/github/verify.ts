/**
 * Verification (SPEC §5), in two phases because GitHub's costs differ ~20×:
 *
 *   screen   ~0.6 s per 50 repos: flags, stars, and the top-level file list (to find the README).
 *   history  ~0.2 s *per repo* of GitHub server time: the latest commits on the default branch,
 *            to count distinct non-bot push days. GraphQL server time is itself rate-limited, so
 *            this runs in small batches under a time budget.
 */
import { config } from "../config";
import { chunk, log, mapLimit } from "../util";
import { graphql } from "./client";

// ── screen ───────────────────────────────────────────────────────────────────

const SCREEN_QUERY = /* GraphQL */ `
  query Screen($ids: [ID!]!) {
    rateLimit { cost remaining }
    nodes(ids: $ids) {
      ... on Repository {
        databaseId
        id
        nameWithOwner
        stargazerCount
        isFork
        isMirror
        isTemplate
        isArchived
        isPrivate
        pushedAt
        root: object(expression: "HEAD:") { ... on Tree { entries { name type oid size } } }
      }
    }
  }
`;

/** `size` is only requested by the member screen; it is slow to compute on big trees. */
type TreeEntry = { name: string; type: string; oid: string; size?: number };

type RawScreen = {
  databaseId: number;
  id: string;
  nameWithOwner: string;
  stargazerCount: number;
  isFork: boolean;
  isMirror: boolean;
  isTemplate: boolean;
  isArchived: boolean;
  isPrivate: boolean;
  pushedAt: string | null;
  root: { entries: TreeEntry[] } | null;
};

export type Screened = {
  id: number;
  nodeId: string;
  fullName: string;
  stars: number;
  pushedAt: string | null;
  disqualified: string | null; // private / fork / mirror / template / archived
  readme: { path: string; oid: string; bytes: number } | null;
};

/** README.md beats README.rst beats README; any case. */
const README_RANK = [/^readme\.md$/i, /^readme\.markdown$/i, /^readme\.(rst|adoc|org)$/i, /^readme\.txt$/i, /^readme$/i];

export function pickReadme(entries: TreeEntry[]) {
  for (const pattern of README_RANK) {
    const e = entries.find((x) => x.type === "blob" && pattern.test(x.name) && (x.size ?? 1) > 0);
    if (e) return { path: e.name, oid: e.oid, bytes: e.size ?? 0 };
  }
  return null;
}

export function toScreened(r: RawScreen): Screened {
  const disqualified = r.isPrivate
    ? "private"
    : r.isFork
      ? "fork"
      : r.isMirror
        ? "mirror"
        : r.isTemplate
          ? "template"
          : r.isArchived
            ? "archived"
            : null;
  return {
    id: r.databaseId,
    nodeId: r.id,
    fullName: r.nameWithOwner,
    stars: r.stargazerCount,
    pushedAt: r.pushedAt,
    disqualified,
    readme: r.root ? pickReadme(r.root.entries) : null,
  };
}

async function screenBatch(ids: string[]): Promise<{ found: Screened[]; missing: string[] }> {
  try {
    const res = await graphql<{ nodes: (RawScreen | null)[] }>(SCREEN_QUERY, { ids });
    const found: Screened[] = [];
    const missing: string[] = [];
    (res.data?.nodes ?? []).forEach((n, i) => (n?.databaseId ? found.push(toScreened(n)) : missing.push(ids[i]!)));
    return { found, missing };
  } catch (err) {
    if (ids.length > 5) {
      const mid = Math.ceil(ids.length / 2);
      const [a, b] = await Promise.all([screenBatch(ids.slice(0, mid)), screenBatch(ids.slice(mid))]);
      return { found: [...a.found, ...b.found], missing: [...a.missing, ...b.missing] };
    }
    log("screen", `batch of ${ids.length} failed`, { error: String(err).slice(0, 200) });
    return { found: [], missing: [] }; // unknown, not missing: leave untouched this run
  }
}

/** `missing` = ids GitHub says no longer exist (deleted, or made private). */
/**
 * Light re-check of pool members. Stops starting new batches at `deadline`: members left out are
 * kept as they are and get the cheap star-count upkeep instead (their monthly re-verify still comes).
 */
export async function screenRepos(nodeIds: string[], deadline = Infinity) {
  const found: Screened[] = [];
  const missing: string[] = [];
  const batches = chunk(nodeIds, config.screen.batchSize);
  let done = 0;
  await mapLimit(batches, config.screen.concurrency, async (ids) => {
    if (Date.now() > deadline) return;
    const r = await screenBatch(ids);
    found.push(...r.found);
    missing.push(...r.missing);
    if (++done % 100 === 0) log("screen", `${done}/${batches.length} batches`, { screened: found.length });
  });
  return { found, missing };
}

// ── commit history (+ screen fields, so new finds need only one call) ────────

const HISTORY_QUERY = /* GraphQL */ `
  query History($ids: [ID!]!) {
    rateLimit { cost remaining }
    nodes(ids: $ids) {
      ... on Repository {
        databaseId
        id
        nameWithOwner
        stargazerCount
        isFork
        isMirror
        isTemplate
        isArchived
        isPrivate
        pushedAt
        root: object(expression: "HEAD:") { ... on Tree { entries { name type oid } } }
        defaultBranchRef {
          target { ... on Commit { history(first: ${config.history.commitsToScan}) { nodes { committedDate author { name } } } } }
        }
      }
    }
  }
`;

type Commit = { committedDate: string; author: { name: string | null } | null };
type RawHistory = RawScreen & { defaultBranchRef: { target: { history?: { nodes: Commit[] } } | null } | null };

export type Activity = { pushDates: string[]; commits30d: number };

const BOT = /\[bot\]|^(dependabot|renovate|github-actions|pre-commit-ci|allcontributors|semantic-release-bot|greenkeeper|snyk-bot|imgbot|mergify|actions-user)\b/i;

export const isBotCommit = (c: Commit) => BOT.test(c.author?.name ?? "");

/** Distinct UTC days with non-bot commits in the 30 days before `now`, oldest first. */
export function toActivity(commits: Commit[], now: Date): Activity {
  const since = now.getTime() - 30 * 86_400_000;
  const recent = commits.filter((c) => !isBotCommit(c) && new Date(c.committedDate).getTime() >= since);
  const days = [...new Set(recent.map((c) => c.committedDate.slice(0, 10)))].sort();
  return { pushDates: days, commits30d: recent.length };
}

/**
 * Screen + commit activity for as many repos as fit before `deadline`, one request at a time
 * (GraphQL server time is rate-limited). Batches shrink after a timeout and grow back after
 * successes. Returns what it got through; the rest wait for another night.
 */
export async function fetchActivity(nodeIds: string[], now: Date, deadline: number) {
  const out = new Map<string, Activity>();
  const screened = new Map<string, Screened>();
  let batch: number = config.history.batchSize;
  let i = 0;
  let calls = 0;
  let timeouts = 0;
  const runOne = async (ids: string[]) => {
    try {
      const res = await graphql<{ nodes: (RawHistory | null)[] }>(HISTORY_QUERY, { ids }, { retries: 0 });
      for (const n of res.data?.nodes ?? []) {
        if (!n?.databaseId) continue;
        screened.set(n.id, toScreened(n));
        out.set(n.id, toActivity(n.defaultBranchRef?.target?.history?.nodes ?? [], now));
      }
      return true;
    } catch {
      return false;
    }
  };

  while (i < nodeIds.length && Date.now() < deadline) {
    const ids = nodeIds.slice(i, i + batch);
    calls++;
    if (await runOne(ids)) {
      i += ids.length;
      if (batch < config.history.batchSize) batch++;
    } else if (batch > 1) {
      timeouts++;
      batch = Math.max(1, Math.floor(batch / 2));
    } else {
      i += 1; // a single repo that always times out: skip it tonight
      timeouts++;
    }
    if (calls % 100 === 0) log("history", `${i}/${nodeIds.length} repos`, { batch, timeouts });
  }
  return { activity: out, screened, attempted: i, timeouts };
}

// ── stars only ───────────────────────────────────────────────────────────────

const STARS_QUERY = /* GraphQL */ `
  query Stars($ids: [ID!]!) {
    rateLimit { cost remaining }
    nodes(ids: $ids) { ... on Repository { id stargazerCount isArchived isPrivate } }
  }
`;

/** Nightly star snapshot for pool members nothing else touched tonight. */
export async function fetchStarCounts(nodeIds: string[]) {
  const stars = new Map<string, { stars: number; gone: boolean }>();
  await mapLimit(chunk(nodeIds, config.stars.batchSize), config.stars.concurrency, async (ids) => {
    try {
      const res = await graphql<{ nodes: ({ id: string; stargazerCount: number; isArchived: boolean; isPrivate: boolean } | null)[] }>(
        STARS_QUERY,
        { ids },
      );
      res.data?.nodes.forEach((n, i) => {
        stars.set(ids[i]!, n?.id ? { stars: n.stargazerCount, gone: n.isArchived || n.isPrivate } : { stars: 0, gone: true });
      });
    } catch (err) {
      log("stars", `batch of ${ids.length} failed`, { error: String(err).slice(0, 200) });
    }
  });
  return stars;
}
