"use client";

/**
 * "Overnight" scrollytelling section for the landing page: the nightly pipeline told in six
 * steps, with a sticky ASCII panel that re-draws itself (a left-to-right scramble) as each step
 * scrolls into focus. Pure ASCII so every glyph has the same width in any monospace fallback.
 */
import { useEffect, useRef, useState } from "react";

const W = 52;
const H = 18;

/** k: 0 muted, 1 bright, 2 accent, 3 faint. */
type Cell = { c: string; k: 0 | 1 | 2 | 3 };
type Grid = Cell[][];

const STEPS = [
  {
    id: "search",
    title: "Search what moved today",
    body: "Every night forklabs asks GitHub for repos that were pushed to recently. Tens of thousands come back. Star count is not what gets a repo in.",
  },
  {
    id: "filter",
    title: "Drop the noise",
    body: "Mirrors, dotfiles, homework, awesome lists and profile pages are filtered out before anything else happens.",
  },
  {
    id: "read",
    title: "Read every README",
    body: "Each README becomes a point on a map, so repos that do similar things sit together. What you like is a point on the same map, and your picks come from near it.",
  },
  {
    id: "health",
    title: "Check the maintainers",
    body: "For each repo, the latest issues and pull requests from outsiders: did a maintainer answer, how fast, and were the PRs merged. Too little data counts as unknown, not bad.",
  },
  {
    id: "issues",
    title: "Rate the open issues",
    body: "Issues in repos near your interests are rated for size, clarity and how much of the codebase they need. Only the ones that match your level reach you.",
  },
  {
    id: "feed",
    title: "Your feed, in the morning",
    body: "Closest fit first, with smaller projects given room. Pick an issue, fork, send the pull request.",
  },
] as const;

// ---------- scene building ----------

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const blank = (): Grid => Array.from({ length: H }, () => Array.from({ length: W }, () => ({ c: " ", k: 0 as const })));

/** Write text at (x, y). Markers: {accent} <bright> ~faint~. */
function put(g: Grid, x: number, y: number, text: string) {
  let k: Cell["k"] = 0;
  let col = x;
  for (const ch of text) {
    if (ch === "{") { k = 2; continue; }
    if (ch === "<") { k = 1; continue; }
    if (ch === "~") { k = k === 3 ? 0 : 3; continue; }
    if (ch === "}" || ch === ">") { k = 0; continue; }
    if (y >= 0 && y < H && col >= 0 && col < W) g[y]![col] = { c: ch, k };
    col++;
  }
}

function lines(rows: string[]): Grid {
  const g = blank();
  const top = Math.max(0, Math.floor((H - rows.length) / 2));
  rows.forEach((r, i) => put(g, 0, top + i, r));
  return g;
}

const FIELD_ROWS = 15;
type Dot = { x: number; y: number; junk: boolean; glyph: string; bright: boolean; cluster: number };

const DOTS: Dot[] = (() => {
  const r = rng(7);
  const out: Dot[] = [];
  for (let y = 0; y < FIELD_ROWS; y++)
    for (let x = 1; x < W - 1; x++) {
      if (r() > 0.4) continue;
      const g = r();
      out.push({
        x,
        y,
        junk: r() < 0.42,
        glyph: g < 0.6 ? "." : g < 0.8 ? ":" : g < 0.92 ? "+" : "o",
        bright: r() < 0.1,
        cluster: Math.floor(r() * 4),
      });
    }
  return out;
})();

function searchScene(): Grid {
  const g = blank();
  for (const d of DOTS) g[d.y]![d.x] = { c: d.glyph, k: d.bright ? 1 : 0 };
  put(g, 1, H - 2, "<tens of thousands of repos with fresh pushes>");
  return g;
}

function filterScene(): Grid {
  const g = blank();
  for (const d of DOTS) g[d.y]![d.x] = d.junk ? { c: "x", k: 3 } : { c: "o", k: 1 };
  put(g, 1, H - 2, "~x~ dotfiles  ~x~ mirrors  ~x~ homework  ~x~ awesome lists");
  return g;
}

const CLUSTERS = [
  { x: 11, y: 4, label: "cli tools" },
  { x: 39, y: 3, label: "web" },
  { x: 13, y: 11, label: "games" },
  { x: 38, y: 11, label: "ml" },
];
const YOU = { x: 18, y: 6 };

function readScene(): Grid {
  const g = blank();
  const r = rng(11);
  const gauss = () => (r() + r() + r() - 1.5) / 1.5;
  for (const d of DOTS) {
    if (d.junk) continue;
    const c = CLUSTERS[d.cluster]!;
    const x = Math.round(c.x + gauss() * 9);
    const y = Math.round(c.y + gauss() * 3);
    if (x < 1 || x >= W - 1 || y < 0 || y >= FIELD_ROWS || g[y]![x]!.c !== " ") continue;
    const near = ((x - YOU.x) / 2) ** 2 + (y - YOU.y) ** 2 < 3.2 ** 2;
    g[y]![x] = { c: "o", k: near ? 2 : 0 };
  }
  for (const c of CLUSTERS) put(g, c.x - Math.floor(c.label.length / 2), c.y - 3 < 0 ? c.y + 3 : c.y - 3, `<${c.label}>`);
  put(g, YOU.x, YOU.y, "{@ you}");
  put(g, 1, H - 2, "similar repos sit together. {@} is what you like");
  return g;
}

const SCENES: Grid[] = [
  searchScene(),
  filterScene(),
  readScene(),
  lines([
    " <repo>              <reply>    <outside PRs merged>",
    "",
    " tidewater/quill     ~2 days    {[########--]} 8/10",
    " lumen/sketchpad     ~4 days    {[######----]} 6/10",
    " ember/kiln          ~3 weeks   [##--------] 2/10",
    " orbit/dotlog        no data    ~[..........]~ unknown",
    "",
    "",
    " ~latest issues and PRs from outsiders, per repo~",
  ]),
  lines([
    " <tidewater/quill>   open issues, rated overnight",
    "",
    " #142  add a --quiet flag        {[##---]}  {fits}",
    " #138  wrap long lines           {[###--]}  {fits}",
    " #131  respect NO_COLOR          {[#----]}  {fits}",
    " #127  rewrite the parser        [#####]  too big",
    " #119  question: config path?    ~[.....]~  not a task",
    "",
    "",
    " ~scope, clarity, how much code you need to know~",
  ]),
  lines([
    "   <*>   main",
    "   |",
    "   *     v0.9.2",
    "   |{\\}",
    "   | {*}   {fork: you/quill}",
    "   | {|}",
    "   | {*}   {fix: respect NO_COLOR}",
    "   | {|}",
    "   |{/}",
    "   <*>   <merged, #131 closed>",
    "   |",
    "   *     v0.9.3, with your fix",
  ]),
];

// ---------- rendering ----------

const NOISE = "!#$%&*+-/<=>?@[]^_|~";
const CLASS = ["k0", "k1", "k2", "k3"] as const;
const esc = (c: string) => (c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c);

function toHtml(g: Grid): string {
  return g
    .map((row) => {
      let html = "";
      let run = "";
      let k = -1;
      for (const cell of row) {
        if (cell.k !== k) {
          if (run) html += `<span class="${CLASS[k as 0]}">${run}</span>`;
          run = "";
          k = cell.k;
        }
        run += esc(cell.c);
      }
      if (run) html += `<span class="${CLASS[k as 0]}">${run}</span>`;
      return html;
    })
    .join("\n");
}

const INITIAL_HTML = toHtml(SCENES[0]!);

export function Overnight() {
  const preRef = useRef<HTMLPreElement>(null);
  const stepRefs = useRef<(HTMLLIElement | null)[]>([]);
  const listRef = useRef<HTMLOListElement>(null);
  const [stage, setStage] = useState(0);
  const [progress, setProgress] = useState(0);
  const shown = useRef<Grid>(SCENES[0]!);

  // Scroll position decides the active step and the progress bar.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = window.innerHeight * 0.55;
      let active = 0;
      stepRefs.current.forEach((el, i) => {
        if (el && el.getBoundingClientRect().top < line) active = i;
      });
      setStage(active);
      const list = listRef.current?.getBoundingClientRect();
      if (list) setProgress(Math.round(Math.min(1, Math.max(0, (line - list.top) / list.height)) * 20) / 20);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  // Re-draw the panel: each cell flips through a random glyph, sweeping left to right.
  useEffect(() => {
    const pre = preRef.current;
    const from = shown.current;
    const to = SCENES[stage]!;
    if (!pre || from === to) return;
    shown.current = to;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      pre.innerHTML = toHtml(to);
      return;
    }
    const r = rng(stage + 1);
    const delay = to.map((row) => row.map((_, x) => (x / W) * 320 + r() * 140));
    const start = performance.now();
    const FLIP = 110;
    let frame = 0;
    const tick = (now: number) => {
      const t = now - start;
      let done = true;
      const g: Grid = to.map((row, y) =>
        row.map((cell, x) => {
          const old = from[y]![x]!;
          if (old.c === cell.c && old.k === cell.k) return cell;
          const local = t - delay[y]![x]!;
          if (local < 0) {
            done = false;
            return old;
          }
          if (local < FLIP) {
            done = false;
            if (cell.c === " " && local > FLIP / 2) return cell;
            return { c: NOISE[Math.floor(Math.random() * NOISE.length)]!, k: 3 };
          }
          return cell;
        }),
      );
      pre.innerHTML = toHtml(g);
      if (!done) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      pre.innerHTML = toHtml(to);
    };
  }, [stage]);

  const filled = Math.round(progress * 20);

  return (
    <section id="overnight" className="border-t border-line">
      <div className="mx-auto max-w-6xl px-5 pt-20 sm:px-8 sm:pt-28">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <h2 className="headline max-w-[14ch] text-[34px] sm:text-[48px]">While you sleep.</h2>
          <p className="max-w-[26rem] text-[15px] leading-relaxed text-muted">
            Your feed is built once a night, before you open it. Here is what happens in between.
          </p>
        </div>

        <div className="mt-10 grid gap-x-16 lg:mt-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
          {/* Sticky ASCII panel: first on mobile (pinned under the top), right column on desktop. */}
          <div className="sticky top-0 z-10 -mx-5 bg-ink px-5 pt-3 pb-4 sm:-mx-8 sm:px-8 lg:static lg:order-last lg:mx-0 lg:bg-transparent lg:p-0">
            <div aria-hidden className="border border-line bg-surface lg:sticky lg:top-[calc(50vh-210px)]">
              <div className="flex items-center justify-between border-b border-line px-4 py-2.5 font-mono text-[12px] text-muted">
                <span>
                  <span className="text-accent-fg">$</span> pnpm nightly
                </span>
                <span>03:23 UTC</span>
              </div>
              <pre
                ref={preRef}
                className="ascii overflow-hidden px-4 py-4 font-mono leading-[1.3]"
                style={{ fontSize: "min(13px, calc((100vw - 76px) / 31.5))" }}
                dangerouslySetInnerHTML={{ __html: INITIAL_HTML }}
              />
              <div className="flex items-center gap-3 border-t border-line px-4 py-2.5 font-mono text-[12px] text-muted">
                <span>
                  [<span className="text-accent-fg">{"#".repeat(filled)}</span>
                  <span className="text-line-strong">{"-".repeat(20 - filled)}</span>]
                </span>
                <span className="tabular-nums">
                  {stage + 1}/{STEPS.length} {STEPS[stage]!.id}
                </span>
              </div>
            </div>
          </div>

          <ol ref={listRef} className="lg:py-[18vh]">
            {STEPS.map((s, i) => (
              <li
                key={s.id}
                ref={(el) => {
                  stepRefs.current[i] = el;
                }}
                className={`flex min-h-[48vh] flex-col justify-center py-8 transition-opacity duration-300 lg:min-h-[64vh] ${i === stage ? "opacity-100" : "opacity-35"}`}
              >
                <span className="font-mono text-[13px] tabular-nums text-accent-fg">
                  {i + 1}/{STEPS.length}
                </span>
                <h3 className="mt-2 text-[24px] font-semibold tracking-tight sm:text-[28px]">{s.title}</h3>
                <p className="mt-3 max-w-[30rem] text-[15px] leading-relaxed text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
