import { describe, expect, it } from "vitest";
import type { SearchRepo } from "./github/search";
import { initialSlices } from "./github/search";
import { isBotCommit, pickReadme, toActivity, type Activity, type Screened } from "./github/verify";
import { appendStarSnapshot, decide, mergePushDates, trimToCap, upkeep, type RepoRow } from "./pool";

const now = new Date("2026-11-30T03:00:00Z");

const screen = (over: Partial<Screened> = {}): Screened => ({
  id: 1,
  nodeId: "R_1",
  fullName: "tide/quill",
  stars: 40,
  pushedAt: "2026-11-29T10:00:00Z",
  disqualified: null,
  readme: { path: "README.md", oid: "abc", bytes: 3000 },
  ...over,
});

const active = (days = ["2026-11-20", "2026-11-25", "2026-11-28"]): Activity => ({ pushDates: days, commits30d: 12 });

const search = (over: Partial<SearchRepo> = {}): SearchRepo => ({
  id: 1,
  node_id: "R_1",
  full_name: "tide/quill",
  name: "quill",
  owner: { login: "tide", type: "Organization" },
  description: "Markdown linter",
  homepage: "",
  language: "Rust",
  topics: ["cli"],
  license: { spdx_id: "MIT" },
  stargazers_count: 40,
  size: 900,
  fork: false,
  archived: false,
  is_template: false,
  mirror_url: null,
  created_at: "2026-11-02T00:00:00Z", // young enough for the Early badge (< 30 days)
  pushed_at: "2026-11-29T10:00:00Z",
  ...over,
});

const ok = { verdict: "ok" } as const;

const admitted = (over: { id?: number; activity?: Activity } = {}): RepoRow => {
  const id = over.id ?? 1;
  const d = decide({ screen: screen({ id, nodeId: `R_${id}` }), activity: over.activity ?? active(), search: search({ id }), existing: null, junk: ok, now });
  if (!d.keep) throw new Error(`expected keep, got ${d.reason}`);
  return d.row;
};

describe("appendStarSnapshot", () => {
  it("replaces today's entry instead of duplicating it", () => {
    expect(appendStarSnapshot(["2026-11-30"], [10], "2026-11-30", 12)).toEqual({ star_days: ["2026-11-30"], star_counts: [12] });
  });
  it("drops snapshots older than the history window", () => {
    expect(appendStarSnapshot(["2026-10-01", "2026-11-20"], [1, 5], "2026-11-30", 9)).toEqual({
      star_days: ["2026-11-20", "2026-11-30"],
      star_counts: [5, 9],
    });
  });
});

describe("mergePushDates", () => {
  it("unions, dedupes, sorts and keeps the last 30 days", () => {
    expect(mergePushDates(now, ["2026-10-15", "2026-11-20"], ["2026-11-29", "2026-11-20"])).toEqual(["2026-11-20", "2026-11-29"]);
  });
});

describe("decide", () => {
  it("admits a small active repo with a README, counting tonight's push sighting", () => {
    const d = decide({ screen: screen(), activity: active(), search: search(), existing: null, junk: ok, now });
    expect(d.keep).toBe(true);
    if (!d.keep) return;
    expect(d.row.pool_door).toBe("small_alive");
    expect(d.row.push_dates).toEqual(["2026-11-20", "2026-11-25", "2026-11-28", "2026-11-29"]);
    expect(d.row.push_days_30d).toBe(4);
    expect(d.row.is_early).toBe(true);
    expect(d.row.license).toBe("MIT");
    expect(d.row.homepage).toBeNull();
    expect(d.row.verified_at).toBe(now.toISOString());
    expect(d.readmeChanged).toBe(true);
  });

  it.each([
    ["no README", screen({ readme: null })],
    ["fork", screen({ disqualified: "fork" })],
  ])("rejects: %s", (reason, s) => {
    expect(decide({ screen: s, activity: active(), search: search(), existing: null, junk: ok, now })).toEqual({ keep: false, reason });
  });

  it("rejects old repos with too few push days", () => {
    const d = decide({
      screen: screen(),
      activity: active(["2026-11-20"]),
      search: search({ created_at: "2020-01-01T00:00:00Z", pushed_at: "2026-11-20T10:00:00Z" }),
      existing: null,
      junk: ok,
      now,
    });
    expect(d).toEqual({ keep: false, reason: "not popular, not active enough" });
  });

  it("waits for a commit-history check before admitting a new repo", () => {
    expect(decide({ screen: screen(), activity: null, search: search(), existing: null, junk: ok, now })).toEqual({
      keep: false,
      reason: "activity not checked yet",
    });
  });

  it("rejects junk even when active", () => {
    expect(decide({ screen: screen(), activity: active(), search: search(), existing: null, junk: { verdict: "junk", reason: "dotfiles" }, now })).toEqual({
      keep: false,
      reason: "dotfiles",
    });
  });

  it("keeps a member's embedding and history date when only search saw it tonight", () => {
    const existing: RepoRow = { ...admitted(), embedded_at: "2026-11-29T03:00:00Z", readme_chars: 2500, verified_at: "2026-11-10T03:00:00Z" };
    const d = decide({ screen: screen({ stars: 45 }), activity: null, search: null, existing, junk: ok, now });
    expect(d.keep && d.readmeChanged).toBe(false);
    if (!d.keep) return;
    expect(d.row.embedded_at).toBe("2026-11-29T03:00:00Z");
    expect(d.row.verified_at).toBe("2026-11-10T03:00:00Z");
    expect(d.row.description).toBe("Markdown linter");
    expect(d.row.stars).toBe(45);
  });

  it("re-embeds when the README changed", () => {
    const existing: RepoRow = { ...admitted(), embedded_at: "2026-11-29T03:00:00Z" };
    const d = decide({ screen: screen({ readme: { path: "README.md", oid: "new", bytes: 10 } }), activity: null, search: null, existing, junk: ok, now });
    expect(d.keep && d.readmeChanged).toBe(true);
  });

  it("flags unclear repos instead of dropping them", () => {
    const d = decide({ screen: screen(), activity: active(), search: search(), existing: null, junk: { verdict: "unclear", reason: "x" }, now });
    expect(d.keep && d.row.review_flag).toBe("unclear");
  });
});

describe("upkeep + trimToCap", () => {
  it("records a snapshot and keeps an active member", () => {
    const r = upkeep(admitted(), 60, new Date("2026-12-01T03:00:00Z"));
    expect(r?.star_days).toEqual(["2026-11-30", "2026-12-01"]);
    expect(r?.stars).toBe(60);
  });

  it("drops a member once its push days age out", () => {
    const old = { ...admitted(), created_at: "2020-01-01T00:00:00Z" };
    expect(upkeep(old, 40, new Date("2026-12-24T03:00:00Z"))?.push_days_30d).toBe(3); // Nov 25, 28, 29 still count
    expect(upkeep(old, 40, new Date("2026-12-29T03:00:00Z"))).toBeNull();
  });

  it("keeps the highest priorities and lets incumbents win near-ties", () => {
    const rows = [admitted({ id: 1 }), admitted({ id: 2 }), admitted({ id: 3 })].map((r, i) => ({ ...r, pool_priority: [0.5, 0.51, 0.2][i]! }));
    expect(trimToCap(rows, new Set(), 2).keep.map((r) => r.id)).toEqual([2, 1]);
    const { keep, drop } = trimToCap(rows, new Set([1]), 1);
    expect(keep.map((r) => r.id)).toEqual([1]);
    expect(drop.map((r) => r.id)).toEqual([2, 3]);
  });

  it("lets a Show HN repo keep its seat over a slightly higher one", () => {
    const rows = [admitted({ id: 1 }), admitted({ id: 2 })].map((r, i) => ({ ...r, pool_priority: [0.5, 0.55][i]! }));
    expect(trimToCap(rows, new Set(), 1, new Set([1])).keep.map((r) => r.id)).toEqual([1]);
  });
});

describe("verify helpers", () => {
  it("ignores bot commits and old commits when counting push days", () => {
    const a = toActivity(
      [
        { committedDate: "2026-11-29T10:00:00Z", author: { name: "Ada" } },
        { committedDate: "2026-11-29T12:00:00Z", author: { name: "Ada" } },
        { committedDate: "2026-11-28T10:00:00Z", author: { name: "dependabot[bot]" } },
        { committedDate: "2026-11-27T10:00:00Z", author: { name: "renovate" } },
        { committedDate: "2026-11-20T10:00:00Z", author: { name: "Lin" } },
        { committedDate: "2026-09-01T10:00:00Z", author: { name: "Lin" } },
      ],
      now,
    );
    expect(a).toEqual({ pushDates: ["2026-11-20", "2026-11-29"], commits30d: 3 });
    expect(isBotCommit({ committedDate: "", author: { name: "Ada Lovelace" } })).toBe(false);
  });

  it("prefers README.md and ignores empty files and directories", () => {
    expect(
      pickReadme([
        { name: "README", type: "blob", oid: "a", size: 10 },
        { name: "readme.MD", type: "blob", oid: "b", size: 0 },
        { name: "Readme.md", type: "tree", oid: "c", size: 0 },
        { name: "README.rst", type: "blob", oid: "d", size: 50 },
      ]),
    ).toEqual({ path: "README.rst", oid: "d", bytes: 50 });
    expect(pickReadme([{ name: "readme.md", type: "blob", oid: "e", size: 5 }])).toEqual({ path: "readme.md", oid: "e", bytes: 5 });
    expect(pickReadme([{ name: "src", type: "tree", oid: "f", size: 0 }])).toBeNull();
  });

  it("slices a discovery window without gaps", () => {
    const s = initialSlices(new Date("2026-11-29T00:00:00Z"), new Date("2026-11-29T01:10:00Z"), 30);
    expect(s.map(([a, b]) => [a.toISOString().slice(11, 16), b.toISOString().slice(11, 16)])).toEqual([
      ["00:00", "00:30"],
      ["00:30", "01:00"],
      ["01:00", "01:10"],
    ]);
  });
});
