import { describe, expect, it } from "vitest";
import { eligible, pickForRating, starterRank, type RawIssue } from "./github/issues";
import { languagesFirst, validRating } from "./issues";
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


describe("newcomer issues first", () => {
  const raw = (n: number, labels: string[]): RawIssue => ({
    databaseId: n,
    number: n,
    title: `#${n}`,
    url: "",
    body: "",
    updatedAt: "2026-11-30T00:00:00Z",
    author: { login: "someone" },
    labels: { nodes: labels.map((name) => ({ name })) },
    comments: { totalCount: 0 },
    assignees: { totalCount: 0 },
    closedByPullRequestsReferences: { totalCount: 0 },
  });
  it("ranks labels", () => {
    expect(starterRank(["Good First Issue"])).toBe(2);
    expect(starterRank(["good-first-issue", "bug"])).toBe(2);
    expect(starterRank(["help wanted"])).toBe(1);
    expect(starterRank(["docs"])).toBe(1);
    expect(starterRank(["Contributor Friendly"])).toBe(2);
    expect(starterRank(["bug", "uneasy"])).toBe(0);
  });
  it("puts labelled issues first, dedupes, keeps recency within a rank", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    const picked = pickForRating([raw(1, []), raw(2, ["help wanted"]), raw(3, ["good first issue"]), raw(3, ["good first issue"]), raw(4, [])], now, 3);
    expect(picked.map((i) => i.number)).toEqual([3, 2, 1]);
  });
  it("orders repos in the user's languages first", () => {
    const rows = [
      { id: 1, primary_lang: "Rust" },
      { id: 2, primary_lang: "Python" },
      { id: 3, primary_lang: null },
      { id: 4, primary_lang: "python" },
    ];
    expect(languagesFirst(rows, new Set(["python"]))).toEqual([2, 4, 1, 3]);
  });
});
