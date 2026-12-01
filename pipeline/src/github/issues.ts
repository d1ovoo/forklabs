/** Open issues for candidate repos (SPEC §6.4), with what's needed to skip the ones nobody should pick up. */
import { ISSUE_STALE_DAYS } from "@forklabs/core";
import { config } from "../config";
import { chunk, log } from "../util";
import { graphql } from "./client";

/**
 * Labels maintainers use for newcomer work. GitHub's label filter matches exact names, so common
 * spellings are listed; the rater sees labelled issues first, since those are the ones most likely
 * to reach a beginner's deck.
 */
export const STARTER_LABELS = [
  "good first issue", "good-first-issue", "Good First Issue", "good first contribution", "first-timers-only",
  "beginner", "beginner-friendly", "easy", "starter", "help wanted", "help-wanted", "Help Wanted",
  "documentation", "docs", "Documentation", "Contributor Friendly", "contributor friendly", "up-for-grabs",
];

const ISSUE_FIELDS = /* GraphQL */ `
  nodes {
    databaseId number title url body updatedAt
    author { login }
    labels(first: 8) { nodes { name } }
    comments { totalCount }
    assignees { totalCount }
    closedByPullRequestsReferences(first: 3, includeClosedPrs: false) { totalCount }
  }
`;

const ISSUES_QUERY = /* GraphQL */ `
  query OpenIssues($ids: [ID!]!, $starter: [String!]) {
    rateLimit { cost remaining }
    nodes(ids: $ids) {
      ... on Repository {
        id
        databaseId
        starter: issues(states: OPEN, labels: $starter, first: 10, orderBy: { field: UPDATED_AT, direction: DESC }) { ${ISSUE_FIELDS} }
        recent: issues(states: OPEN, first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) { ${ISSUE_FIELDS} }
      }
    }
  }
`;

export type RawIssue = {
  databaseId: number;
  number: number;
  title: string;
  url: string;
  body: string;
  updatedAt: string;
  author: { login: string } | null;
  labels: { nodes: { name: string }[] };
  comments: { totalCount: number };
  assignees: { totalCount: number };
  closedByPullRequestsReferences: { totalCount: number };
};

export type OpenIssue = {
  id: number;
  repoId: number;
  number: number;
  title: string;
  url: string;
  body: string;
  updatedAt: string;
  labels: string[];
  comments: number;
};

/**
 * Skip (SPEC §6.4): assigned, has an open linked PR, untouched for over a year, opened by a bot
 * (dependency dashboards and the like). Questions/discussions are left to the LLM (is_actionable).
 */
export function eligible(i: RawIssue, now: Date): boolean {
  if (i.assignees.totalCount > 0) return false;
  if (i.closedByPullRequestsReferences.totalCount > 0) return false;
  if (now.getTime() - new Date(i.updatedAt).getTime() > ISSUE_STALE_DAYS * 86_400_000) return false;
  if (!i.author || /\[bot\]$|^(dependabot|renovate|github-actions)/i.test(i.author.login)) return false;
  return true;
}

/** 2 = newcomer label, 1 = help wanted / docs, 0 = anything else. */
export function starterRank(labels: readonly string[]): number {
  let best = 0;
  for (const raw of labels) {
    const l = raw.toLowerCase();
    if (/good[\s-]*first|first[\s-]*timer|beginner|\beasy\b|starter|newcomer|contributor[\s-]*friendly/.test(l)) return 2;
    if (/help[\s-]*wanted|\bdocs?\b|documentation/.test(l)) best = 1;
  }
  return best;
}

/** The issues worth rating for one repo: eligible ones, labelled newcomer work first, then most recent. */
export function pickForRating(issues: RawIssue[], now: Date, n: number): RawIssue[] {
  const seen = new Set<number>();
  return issues
    .filter((i) => (seen.has(i.databaseId) ? false : (seen.add(i.databaseId), true)))
    .filter((i) => eligible(i, now))
    .map((i, k) => ({ i, k, rank: starterRank(i.labels.nodes.map((l) => l.name)) }))
    .sort((a, b) => b.rank - a.rank || a.k - b.k)
    .slice(0, n)
    .map((x) => x.i);
}

export async function fetchOpenIssues(nodeIds: string[], now: Date, deadline: number) {
  const out = new Map<number, OpenIssue[]>(); // repo databaseId → its eligible open issues
  for (const ids of chunk(nodeIds, config.issues.reposPerCall)) {
    if (Date.now() > deadline) break;
    try {
      const res = await graphql<{ nodes: ({ id: string; databaseId: number; starter: { nodes: RawIssue[] }; recent: { nodes: RawIssue[] } } | null)[] }>(
        ISSUES_QUERY,
        { ids, starter: STARTER_LABELS },
        { retries: 1 },
      );
      for (const repo of res.data?.nodes ?? []) {
        if (!repo?.databaseId) continue;
        out.set(
          repo.databaseId,
          pickForRating([...repo.starter.nodes, ...repo.recent.nodes], now, config.issues.issuesPerRepo)
            .map((i) => ({
              id: i.databaseId,
              repoId: repo.databaseId,
              number: i.number,
              title: i.title,
              url: i.url,
              body: (i.body ?? "").slice(0, config.issues.bodyChars),
              updatedAt: i.updatedAt,
              labels: i.labels.nodes.map((l) => l.name),
              comments: i.comments.totalCount,
            })),
        );
      }
    } catch (err) {
      log("issues", `fetch batch failed`, { error: String(err).slice(0, 200) });
    }
  }
  return out;
}
