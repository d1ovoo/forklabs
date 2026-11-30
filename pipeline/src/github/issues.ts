/** Open issues for candidate repos (SPEC §6.4), with what's needed to skip the ones nobody should pick up. */
import { ISSUE_STALE_DAYS } from "@forklabs/core";
import { config } from "../config";
import { chunk, log } from "../util";
import { graphql } from "./client";

const ISSUES_QUERY = /* GraphQL */ `
  query OpenIssues($ids: [ID!]!) {
    rateLimit { cost remaining }
    nodes(ids: $ids) {
      ... on Repository {
        id
        databaseId
        issues(states: OPEN, first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) {
          nodes {
            databaseId number title url body updatedAt
            author { login }
            labels(first: 8) { nodes { name } }
            comments { totalCount }
            assignees { totalCount }
            closedByPullRequestsReferences(first: 3, includeClosedPrs: false) { totalCount }
          }
        }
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

export async function fetchOpenIssues(nodeIds: string[], now: Date, deadline: number) {
  const out = new Map<number, OpenIssue[]>(); // repo databaseId → its eligible open issues
  for (const ids of chunk(nodeIds, config.issues.reposPerCall)) {
    if (Date.now() > deadline) break;
    try {
      const res = await graphql<{ nodes: ({ id: string; databaseId: number; issues: { nodes: RawIssue[] } } | null)[] }>(
        ISSUES_QUERY,
        { ids },
        { retries: 1 },
      );
      for (const repo of res.data?.nodes ?? []) {
        if (!repo?.databaseId) continue;
        out.set(
          repo.databaseId,
          repo.issues.nodes
            .filter((i) => eligible(i, now))
            .slice(0, config.issues.issuesPerRepo)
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
