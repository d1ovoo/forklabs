import { describe, expect, it } from "vitest";
import { HEALTH_PRIOR, computeHealth, isEarly, responseScore, shrink, type HealthItem } from "./scoring";

const now = new Date("2026-12-01T00:00:00Z");
const hAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const item = (over: Partial<HealthItem>): HealthItem => ({
  kind: "issue",
  outside: true,
  createdAt: hAgo(24 * 30),
  firstMaintainerReplyAt: null,
  merged: false,
  closed: false,
  ...over,
});
const base = { pushDays30d: 10, mergedPrs30d: 5, sizeKb: 2000, readmeChars: 3000, hasContributing: false, goodFirstIssues: 0, now };

describe("shrink", () => {
  it("returns the prior with no evidence: missing evidence is not negative evidence", () => {
    expect(shrink(null, 0)).toBe(HEALTH_PRIOR);
    expect(shrink(0, 0)).toBe(HEALTH_PRIOR);
  });
  it("moves toward the observation as evidence grows", () => {
    expect(shrink(1, 1)).toBeLessThan(shrink(1, 50));
    expect(shrink(1, 50)).toBeGreaterThan(0.9);
  });
});

describe("responseScore", () => {
  it("is 1 for instant replies and 0 for two weeks", () => {
    expect(responseScore(0)).toBe(1);
    expect(responseScore(336)).toBe(0);
    expect(responseScore(24)).toBeGreaterThan(responseScore(96));
  });
});

describe("computeHealth", () => {
  it("measures response from the maintainer's first reply, and counts old silence as two weeks", () => {
    const items = [
      item({ firstMaintainerReplyAt: new Date(hAgo(24 * 30).getTime() + 2 * 3_600_000) }),
      item({ firstMaintainerReplyAt: new Date(hAgo(24 * 30).getTime() + 10 * 3_600_000) }),
      item({}), // 30 days unanswered → 336 h
      item({ createdAt: hAgo(5) }), // too new to judge
    ];
    expect(computeHealth({ ...base, items }).responseH).toBe(10);
  });

  it("treats a quiet young project as early, scored without contributor stats", () => {
    const h = computeHealth({ ...base, items: [item({})] });
    expect(h.nOutside).toBe(1);
    expect(h.score).toBeGreaterThan(0.3);
  });

  it("rewards a project that reviews and merges outside PRs", () => {
    const reply = (createdAt: Date) => new Date(createdAt.getTime() + 3_600_000);
    const good = Array.from({ length: 8 }, (_, k) => {
      const createdAt = hAgo(24 * (20 + k));
      return item({ kind: "pr", createdAt, firstMaintainerReplyAt: reply(createdAt), merged: true, closed: true });
    });
    const ignored = Array.from({ length: 8 }, (_, k) => item({ kind: "pr", createdAt: hAgo(24 * (20 + k)), closed: k % 2 === 0 }));
    expect(computeHealth({ ...base, items: good }).score).toBeGreaterThan(computeHealth({ ...base, items: ignored }).score);
  });

  it("ignores insiders and items older than the lookback", () => {
    const h = computeHealth({ ...base, items: [item({ outside: false }), item({ createdAt: hAgo(24 * 400) })] });
    expect(h.nOutside).toBe(0);
  });

  it("gives bonuses but never penalties for CONTRIBUTING and good first issues", () => {
    const plain = computeHealth({ ...base, items: [] }).score;
    expect(computeHealth({ ...base, items: [], hasContributing: true, goodFirstIssues: 3 }).score).toBeGreaterThan(plain);
  });
});

describe("isEarly with outside interactions", () => {
  it("an old small repo with almost no outsiders is early", () => {
    expect(isEarly(new Date("2022-01-01"), 200, now, 2)).toBe(true);
  });
  it("but never a big one", () => {
    expect(isEarly(new Date("2022-01-01"), 5000, now, 0)).toBe(false);
  });
});
