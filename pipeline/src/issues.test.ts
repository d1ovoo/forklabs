import { describe, expect, it } from "vitest";
import { eligible } from "./github/issues";
import { validRating } from "./issues";
import { extractJson } from "./llm";

describe("extractJson", () => {
  it("ignores <think> blocks and code fences", () => {
    expect(extractJson('<think>hmm {not json}</think>\n```json\n{"issues": []}\n```')).toEqual({ issues: [] });
  });
  it("throws when there's no object", () => {
    expect(() => extractJson("sorry, I can't")).toThrow();
  });
});

describe("validRating", () => {
  const ok = { number: 3, scope: 2, clarity: 4, codebase_knowledge_needed: 1, skills: ["python"], summary: "Fix typo", is_actionable: true };
  it("accepts a complete rating", () => expect(validRating(ok)).toBe(true));
  it("rejects out-of-range or missing fields", () => {
    expect(validRating({ ...ok, scope: 6 })).toBe(false);
    expect(validRating({ ...ok, clarity: 2.5 })).toBe(false);
    const { summary: _drop, ...noSummary } = ok;
    expect(validRating(noSummary)).toBe(false);
  });
});

describe("eligible", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const base = {
    databaseId: 1,
    number: 1,
    title: "t",
    url: "u",
    body: "",
    updatedAt: "2026-11-20T00:00:00Z",
    author: { login: "ada" },
    labels: { nodes: [] },
    comments: { totalCount: 0 },
    assignees: { totalCount: 0 },
    closedByPullRequestsReferences: { totalCount: 0 },
  };
  it("keeps a fresh, unassigned human issue", () => expect(eligible(base, now)).toBe(true));
  it("skips assigned, already-PR'd, stale and bot issues", () => {
    expect(eligible({ ...base, assignees: { totalCount: 1 } }, now)).toBe(false);
    expect(eligible({ ...base, closedByPullRequestsReferences: { totalCount: 1 } }, now)).toBe(false);
    expect(eligible({ ...base, updatedAt: "2025-06-01T00:00:00Z" }, now)).toBe(false);
    expect(eligible({ ...base, author: { login: "renovate[bot]" } }, now)).toBe(false);
  });
});
