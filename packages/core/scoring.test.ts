import { describe, expect, it } from "vitest";
import {
  historyPriority,
  withShowHn,
  POPULAR_MIN_STARS_PER_30D,
  detectedStack,
  freshnessScore,
  interestScore,
  qualityScore,
  useModeScore,
  interestVector,
  isEarlyByAge,
  mmr,
  poolDoor,
  poolPriority,
  starVelocity30d,
} from "./scoring";
import { cosine } from "./vector";
import { whyLine } from "./reasons";

const now = new Date("2026-11-30T03:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

describe("starVelocity30d", () => {
  it("uses snapshots once they span a week", () => {
    const v = starVelocity30d({
      days: [isoDay(daysAgo(10)), isoDay(daysAgo(5))],
      counts: [100, 120],
      stars: 130,
      createdAt: daysAgo(400),
      now,
    });
    // 30 stars over ~10.1 days → ~89 per 30 days
    expect(v).toBeGreaterThan(85);
    expect(v).toBeLessThan(90);
  });

  it("ignores snapshots older than 30 days", () => {
    const v = starVelocity30d({
      days: [isoDay(daysAgo(60)), isoDay(daysAgo(29))],
      counts: [0, 500],
      stars: 530,
      createdAt: daysAgo(400),
      now,
    });
    expect(v).toBeGreaterThan(29);
    expect(v).toBeLessThan(32);
  });

  it("falls back to stars ÷ age for young repos without history", () => {
    expect(starVelocity30d({ days: [], counts: [], stars: 60, createdAt: daysAgo(20), now })).toBeCloseTo(90, 0);
  });

  it("does not let a brand-new repo divide by ~0 days", () => {
    expect(starVelocity30d({ days: [], counts: [], stars: 14, createdAt: daysAgo(1), now })).toBeCloseTo(60, 0);
  });

  it("returns null for old repos without history: unknown, not zero", () => {
    expect(starVelocity30d({ days: [], counts: [], stars: 5000, createdAt: daysAgo(900), now })).toBeNull();
  });

  it("never reports negative velocity when stars drop", () => {
    expect(
      starVelocity30d({ days: [isoDay(daysAgo(14))], counts: [200], stars: 180, createdAt: daysAgo(900), now }),
    ).toBe(0);
  });
});

describe("poolDoor", () => {
  it("lets fast-growing repos in through the popular door", () => {
    expect(poolDoor({ stars: 3, pushDays30d: 0, velocity30d: POPULAR_MIN_STARS_PER_30D })).toBe("popular");
  });
  it("lets small active repos in", () => {
    expect(poolDoor({ stars: 5, pushDays30d: 3, velocity30d: null })).toBe("small_alive");
  });
  it("rejects repos with too few push days or stars", () => {
    expect(poolDoor({ stars: 5, pushDays30d: 2, velocity30d: 1 })).toBeNull();
    expect(poolDoor({ stars: 4, pushDays30d: 10, velocity30d: null })).toBeNull();
  });
});

describe("poolPriority", () => {
  it("stays within 0–1", () => {
    const max = poolPriority({ stars: 1e6, pushDays30d: 30, velocity30d: 1e5, readmeBytes: 1e6 });
    expect(max).toBeCloseTo(1, 5);
    expect(poolPriority({ stars: 0, pushDays30d: 0, velocity30d: null, readmeBytes: 0 })).toBe(0);
  });

  it("does not let stars alone beat a very active small project", () => {
    const busySmall = poolPriority({ stars: 12, pushDays30d: 20, velocity30d: null, readmeBytes: 4000 });
    const quietBig = poolPriority({ stars: 5000, pushDays30d: 3, velocity30d: null, readmeBytes: 4000 });
    expect(busySmall).toBeGreaterThan(quietBig);
  });
});

describe("isEarlyByAge", () => {
  it("marks repos younger than 120 days", () => {
    expect(isEarlyByAge(daysAgo(119), now)).toBe(true);
    expect(isEarlyByAge(daysAgo(121), now)).toBe(false);
  });
});

describe("interestVector", () => {
  const e = (i: number) => Array.from({ length: 4 }, (_, k) => (k === i ? 1 : 0));
  it("returns null when the user gave nothing", () => {
    expect(interestVector({ chips: [], swipeYes: [], swipeNo: [], text: null, starred: [] })).toBeNull();
  });
  it("uses a lone input as-is (weights rescale)", () => {
    expect(interestVector({ chips: [e(0)], swipeYes: [], swipeNo: [], text: null, starred: [] })).toEqual([1, 0, 0, 0]);
  });
  it("pushes away from disliked swipes and weights swipes above chips", () => {
    const v = interestVector({ chips: [e(0)], swipeYes: [e(1)], swipeNo: [e(2)], text: null, starred: [] })!;
    expect(v[1]).toBeGreaterThan(v[0]!);
    expect(v[2]).toBeLessThan(0);
    expect(Math.hypot(...v)).toBeCloseTo(1, 6);
  });
});

describe("mmr", () => {
  it("prefers a diverse pick over a near-duplicate", () => {
    const q = [1, 0, 0];
    const items = [
      { id: "a", embedding: [0.99, 0.14, 0] },
      { id: "a2", embedding: [0.98, 0.2, 0] },
      { id: "b", embedding: [0.8, 0, 0.6] },
    ];
    expect(mmr(items, (it) => cosine(it.embedding, q), 2, 0.5).map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("detectedStack", () => {
  it("weights recent repos more and drops noise", () => {
    const s = detectedStack(
      [
        { languages: { TypeScript: 1000, CSS: 10 }, pushedAt: now },
        { languages: { Python: 1000 }, pushedAt: daysAgo(720) },
        { languages: { Dockerfile: 500 }, pushedAt: now },
      ],
      now,
      new Set(["Dockerfile"]),
    );
    expect(Object.keys(s)).toEqual(["TypeScript", "Python"]);
    expect(s.TypeScript!).toBeGreaterThan(0.75);
  });
});

describe("Use-mode parts", () => {
  it("maps cosine into 0–1 and clamps", () => {
    expect(interestScore(0.5)).toBe(0);
    expect(interestScore(0.81)).toBeCloseTo(0.5, 5);
    expect(interestScore(0.99)).toBe(1);
  });
  it("treats unknown velocity as neutral-low, not zero", () => {
    expect(qualityScore({ velocity30d: null, readmeChars: 3000 })).toBeCloseTo(0.65, 5);
    expect(qualityScore({ velocity30d: 0, readmeChars: 0 })).toBe(0);
  });
  it("halves freshness every two weeks", () => {
    expect(freshnessScore(daysAgo(14), now)).toBeCloseTo(0.5, 5);
    expect(freshnessScore(null, now)).toBe(0);
  });
  it("weights interest most", () => {
    expect(useModeScore({ interest: 1, quality: 0, freshness: 0 })).toBeCloseTo(0.6, 5);
  });
});

describe("whyLine", () => {
  it("puts the strongest facts first", () => {
    expect(
      whyLine({ topic: "CLI", tasteMatch: false, language: "Rust", writesLanguage: true, pushedAt: daysAgo(2), velocity30d: 120, now }),
    ).toBe("Matches your interest in CLI · Rust, which you write · +120 stars this month · active 2 days ago");
  });
  it("stays short when little is known", () => {
    expect(whyLine({ topic: null, tasteMatch: false, language: null, writesLanguage: false, pushedAt: null, velocity30d: null, now })).toBe("");
  });
});

describe("withShowHn", () => {
  it("nudges Show HN repos a little in both views and leaves others alone", () => {
    expect(withShowHn(0.5, "use", false)).toBe(0.5);
    expect(withShowHn(0.5, "use", true)).toBeCloseTo(0.55);
    expect(withShowHn(0.5, "contribute", true)).toBeCloseTo(0.575);
  });
});

describe("historyPriority", () => {
  const now = new Date("2026-12-03T00:00:00Z");
  const base = { stars: 20, createdAt: new Date("2024-01-01"), hasDescription: true, topicCount: 3, hasLicense: true, onShowHn: false, now };

  it("puts a young repo gaining stars fast ahead of an old one with more stars", () => {
    const young = historyPriority({ ...base, stars: 300, createdAt: new Date("2026-11-03") }); // ~300 stars/30d
    const old = historyPriority({ ...base, stars: 900 });
    expect(young).toBeGreaterThan(old);
  });

  it("ranks more stars higher, all else equal", () => {
    expect(historyPriority({ ...base, stars: 500 })).toBeGreaterThan(historyPriority(base));
  });

  it("nudges for metadata stay smaller than a real star difference", () => {
    const bare = historyPriority({ ...base, stars: 1000, hasDescription: false, topicCount: 0, hasLicense: false });
    expect(bare).toBeGreaterThan(historyPriority({ ...base, stars: 100 }));
  });

  it("always puts Show HN finds first", () => {
    const hn = historyPriority({ ...base, stars: 5, hasDescription: false, topicCount: 0, hasLicense: false, onShowHn: true });
    expect(hn).toBeGreaterThan(historyPriority({ ...base, stars: 50_000, createdAt: new Date("2026-11-20") }));
  });
});
