import { describe, expect, it } from "vitest";
import { languageDislikeFactor, levelSuggestions, rocchio } from "./scoring";
import type { SkillLevel } from "./types";
import { cosine } from "./vector";

const e = (i: number) => Array.from({ length: 3 }, (_, k) => (k === i ? 1 : 0));

describe("rocchio", () => {
  it("moves toward saves and away from dismissals, staying unit length", () => {
    const start = [Math.SQRT1_2, Math.SQRT1_2, 0];
    const v = rocchio(start, [
      { action: "save", embedding: e(0) },
      { action: "dismiss", embedding: e(1) },
    ])!;
    expect(cosine(v, e(0))).toBeGreaterThan(cosine(start, e(0)));
    expect(cosine(v, e(1))).toBeLessThan(cosine(start, e(1)));
    expect(Math.hypot(...v)).toBeCloseTo(1, 6);
  });
  it("counts an opened PR more than a save", () => {
    const start = e(1);
    const saved = rocchio(start, [{ action: "save", embedding: e(0) }])!;
    const pr = rocchio(start, [{ action: "contributed", embedding: e(0) }])!;
    expect(cosine(pr, e(0))).toBeGreaterThan(cosine(saved, e(0)));
  });
  it("also pushes away from a disliked topic", () => {
    const start = [0.6, 0, 0.8];
    const plain = rocchio(start, [{ action: "dismiss", embedding: e(1) }])!;
    const topic = rocchio(start, [{ action: "dismiss", embedding: e(1), topicDislike: e(2) }])!;
    expect(topic[2]!).toBeLessThan(plain[2]!);
  });
  it("can start from nothing", () => {
    expect(rocchio(null, [{ action: "save", embedding: e(0) }])).toEqual(e(0));
    expect(rocchio(null, [])).toBeNull();
  });
});

describe("languageDislikeFactor", () => {
  it("shrinks with each dislike", () => {
    expect(languageDislikeFactor("PHP", { PHP: 2 })).toBeCloseTo(0.7225, 4);
    expect(languageDislikeFactor("Go", { PHP: 2 })).toBe(1);
  });
});

describe("levelSuggestions", () => {
  const levels = new Map<string, SkillLevel>([["python", 2], ["go", 1]]);
  it("suggests one level lower after three 'too hard' answers", () => {
    expect(levelSuggestions(new Map([["Python", 3]]), levels)).toEqual([{ skill: "Python", from: 2, to: 1 }]);
  });
  it("stays quiet below the threshold, at Learning already, or once dismissed", () => {
    expect(levelSuggestions(new Map([["Python", 2]]), levels)).toEqual([]);
    expect(levelSuggestions(new Map([["Go", 5]]), levels)).toEqual([]);
    expect(levelSuggestions(new Map([["Python", 3]]), levels, new Set(["python:1"]))).toEqual([]);
  });
});
