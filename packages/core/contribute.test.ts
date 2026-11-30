import { describe, expect, it } from "vitest";
import { contributeScore, issueScore, levelForIssue, rankIssue, skillMatch, STRETCH_FLOOR } from "./scoring";
import type { SkillLevel } from "./types";

describe("issueScore", () => {
  it("is 1 for a tiny, crystal-clear issue needing no codebase knowledge", () => {
    expect(issueScore({ scope: 1, clarity: 5, knowledgeNeeded: 1 })).toBe(1);
  });
  it("is low for a big, vague, deep issue", () => {
    expect(issueScore({ scope: 5, clarity: 1, knowledgeNeeded: 5 })).toBeCloseTo(0.2, 5);
  });
});

describe("level filter", () => {
  const levels = new Map<string, SkillLevel>([["python", 1], ["rust", 3]]);
  it("finds the level from the issue's skills, else the repo language", () => {
    expect(levelForIssue(["Rust", "docs"], "Python", levels)).toBe(3);
    expect(levelForIssue(["docs"], "Python", levels)).toBe(1);
    expect(levelForIssue(["go"], "Go", levels)).toBeNull();
  });
  it("hides issues above the level", () => {
    expect(rankIssue(0.8, 3, 1)).toBeNull(); // Learning: max 2
    expect(rankIssue(0.8, 3, 2)).not.toBeNull(); // Comfortable: max 3
  });
  it("ranks at-level issues a bit above easier ones for strong users", () => {
    expect(rankIssue(0.7, 5, 3)!).toBeGreaterThan(rankIssue(0.72, 1, 3)!);
  });
});

describe("skillMatch", () => {
  const skills = new Map<string, "confirmed" | "learning">([["typescript", "confirmed"], ["rust", "learning"]]);
  it("weights by the repo's language shares", () => {
    expect(skillMatch({ TypeScript: 0.8, CSS: 0.2 }, "TypeScript", skills)).toBeCloseTo(0.8, 5);
    expect(skillMatch({ Rust: 1 }, "Rust", skills)).toBeCloseTo(0.5, 5);
  });
  it("falls back to the primary language", () => {
    expect(skillMatch(null, "TypeScript", skills)).toBe(1);
  });
});

describe("contributeScore", () => {
  it("never zeroes out a strong interest match: the stretch floor keeps it", () => {
    expect(contributeScore({ interest: 1, skill: 0, health: 1, bestIssue: 1 })).toBeCloseTo(STRETCH_FLOOR, 5);
  });
  it("is multiplicative: a dead project sinks", () => {
    const base = { interest: 0.8, skill: 1, bestIssue: 0.8 };
    expect(contributeScore({ ...base, health: 0.9 })).toBeGreaterThan(contributeScore({ ...base, health: 0.2 }) * 3);
  });
});
