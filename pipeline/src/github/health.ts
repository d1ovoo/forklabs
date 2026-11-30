/**
 * Health inputs (SPEC §6.3) for pool repos: the latest 30 PRs and 30 issues with who opened them
 * and when a maintainer first replied, plus CONTRIBUTING and good-first-issue counts.
 * Heavy (nested connections), so small sequential batches under a time budget.
 */
import { MAINTAINER_ASSOCIATIONS, type HealthItem } from "@forklabs/core";
import { config } from "../config";
import { log } from "../util";
import { graphql } from "./client";

const HEALTH_QUERY = /* GraphQL */ `
  query Health($ids: [ID!]!) {
    rateLimit { cost remaining }
    nodes(ids: $ids) {
      ... on Repository {
        id
        pullRequests(first: 30, orderBy: { field: CREATED_AT, direction: DESC }) {
          nodes {
            author { login } authorAssociation createdAt mergedAt closedAt
            comments(first: 6) { nodes { author { login } authorAssociation createdAt } }
            reviews(first: 4) { nodes { author { login } authorAssociation createdAt } }
          }
        }
        issues(first: 30, orderBy: { field: CREATED_AT, direction: DESC }) {
          nodes {
            author { login } authorAssociation createdAt closedAt
            comments(first: 6) { nodes { author { login } authorAssociation createdAt } }
          }
        }
        c1: object(expression: "HEAD:CONTRIBUTING.md") { __typename }
        c2: object(expression: "HEAD:.github/CONTRIBUTING.md") { __typename }
        c3: object(expression: "HEAD:docs/CONTRIBUTING.md") { __typename }
        goodFirst: issues(states: OPEN, labels: ["good first issue", "good-first-issue", "help wanted", "help-wanted"]) { totalCount }
      }
    }
  }
`;

type Who = { author: { login: string } | null; authorAssociation: string; createdAt: string };
type RawPr = Who & { mergedAt: string | null; closedAt: string | null; comments: { nodes: Who[] }; reviews: { nodes: Who[] } };
type RawIssue = Who & { closedAt: string | null; comments: { nodes: Who[] } };
type RawRepo = {
  id: string;
  pullRequests: { nodes: RawPr[] };
  issues: { nodes: RawIssue[] };
  c1: object | null;
  c2: object | null;
  c3: object | null;
  goodFirst: { totalCount: number };
};

export type HealthInputs = { items: HealthItem[]; mergedPrs30d: number; hasContributing: boolean; goodFirstIssues: number };

const isBot = (w: Who) => !w.author || /\[bot\]$|^(dependabot|renovate|github-actions)/i.test(w.author.login);
const isMaintainer = (w: Who) => !isBot(w) && MAINTAINER_ASSOCIATIONS.has(w.authorAssociation);

/** First maintainer response: a maintainer comment/review, or the item being merged or closed. */
function firstMaintainerReply(created: string, replies: Who[], ...actions: (string | null)[]): Date | null {
  const t = [
    ...replies.filter((r) => isMaintainer(r) && r.createdAt > created).map((r) => r.createdAt),
    ...actions.filter((a): a is string => !!a && a > created),
  ]
    .map((x) => new Date(x).getTime())
    .sort((a, b) => a - b)[0];
  return t === undefined ? null : new Date(t);
}

export function toHealthInputs(r: RawRepo, now: Date): HealthInputs {
  const items: HealthItem[] = [];
  for (const p of r.pullRequests.nodes) {
    if (isBot(p)) continue;
    items.push({
      kind: "pr",
      outside: !MAINTAINER_ASSOCIATIONS.has(p.authorAssociation),
      createdAt: new Date(p.createdAt),
      firstMaintainerReplyAt: firstMaintainerReply(p.createdAt, [...p.comments.nodes, ...p.reviews.nodes], p.mergedAt, p.closedAt),
      merged: !!p.mergedAt,
      closed: !!p.closedAt,
    });
  }
  for (const i of r.issues.nodes) {
    if (isBot(i)) continue;
    items.push({
      kind: "issue",
      outside: !MAINTAINER_ASSOCIATIONS.has(i.authorAssociation),
      createdAt: new Date(i.createdAt),
      firstMaintainerReplyAt: firstMaintainerReply(i.createdAt, i.comments.nodes, i.closedAt),
      merged: false,
      closed: !!i.closedAt,
    });
  }
  const monthAgo = now.getTime() - 30 * 86_400_000;
  return {
    items,
    mergedPrs30d: r.pullRequests.nodes.filter((p) => p.mergedAt && new Date(p.mergedAt).getTime() >= monthAgo).length,
    hasContributing: !!(r.c1 || r.c2 || r.c3),
    goodFirstIssues: r.goodFirst.totalCount,
  };
}

/** Health inputs for as many repos as fit before `deadline`, best first. */
export async function fetchHealthInputs(nodeIds: string[], now: Date, deadline: number) {
  const out = new Map<string, HealthInputs>();
  let batch: number = config.health.batchSize;
  let i = 0;
  let failures = 0;
  while (i < nodeIds.length && Date.now() < deadline) {
    const ids = nodeIds.slice(i, i + batch);
    try {
      const res = await graphql<{ nodes: (RawRepo | null)[] }>(HEALTH_QUERY, { ids }, { retries: 0 });
      for (const n of res.data?.nodes ?? []) if (n?.id) out.set(n.id, toHealthInputs(n, now));
      i += ids.length;
      if (batch < config.health.batchSize) batch++;
    } catch {
      failures++;
      if (batch > 1) batch = Math.max(1, Math.floor(batch / 2));
      else i++; // one repo that always times out: skip it tonight
    }
  }
  log("health", `${out.size} of ${nodeIds.length} repos`, { failures });
  return out;
}
