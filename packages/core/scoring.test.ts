import { describe, expect, it } from "vitest";
import {
  POPULAR_MIN_STARS_PER_30D,
  isEarlyByAge,
  poolDoor,
  poolPriority,
  starVelocity30d,
} from "./scoring";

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
