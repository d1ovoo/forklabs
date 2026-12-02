/**
 * ASCII landscape used behind the landing hero and in the share image: a moonlit granite valley,
 * with the valley floor turned into a perspective grid. The scene is computed as a brightness image (ridged-noise mountains lit from
 * the upper left), then each cell gets a character by brightness, the way photo-to-ASCII
 * converters work. Seeded, so it renders to the same static text on every build: no JS, no image.
 */

export const COLS = 280;
export const ROWS = 112;
export const CELL_ASPECT = 0.6; // a monospace cell is ~0.6 as wide as it is tall (line-height 1)

const RAMP = " .:;+*oO#%@";

/** Colour classes, darkest to brightest; g* are the blue grid. */
import type { Tone } from "./ascii-tones";
export type { Tone };
type Cell = { c: string; t: Tone };

// ---------- noise ----------

function hash(n: number) {
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const smooth = (t: number) => t * t * (3 - 2 * t);
function noise1(x: number, seed: number) {
  const i = Math.floor(x);
  const f = smooth(x - i);
  return hash(i * 374761393 + seed) * (1 - f) + hash((i + 1) * 374761393 + seed) * f;
}
function noise2(x: number, y: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = smooth(x - xi), fy = smooth(y - yi);
  const h = (a: number, b: number) => hash(a * 374761393 + b * 668265263 + seed);
  const top = h(xi, yi) * (1 - fx) + h(xi + 1, yi) * fx;
  const bot = h(xi, yi + 1) * (1 - fx) + h(xi + 1, yi + 1) * fx;
  return top * (1 - fy) + bot * fy;
}
function fbm1(x: number, seed: number, oct = 5) {
  let v = 0, a = 0.5, f = 1, norm = 0;
  for (let o = 0; o < oct; o++) { v += a * noise1(x * f, seed + o * 17); norm += a; a /= 2; f *= 2; }
  return v / norm;
}
/** Ridged multifractal: sharp crests, the classic mountain texture. */
function ridged2(x: number, y: number, seed: number, oct = 5) {
  let v = 0, a = 0.5, f = 1, norm = 0;
  for (let o = 0; o < oct; o++) {
    const n = 1 - Math.abs(2 * noise2(x * f, y * f, seed + o * 31) - 1);
    v += a * n * n;
    norm += a;
    a /= 2;
    f *= 2.1;
  }
  return v / norm;
}
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

// ---------- scene (cell units: x = column, y = row from the top) ----------

const HORIZON = 92;

/** Ridged detail (couloirs, cracks) for rock faces. */
function detail(x: number, y: number, seed: number, scale: number) {
  return ridged2((x * CELL_ASPECT) / scale, y / scale, seed) - 0.5;
}

type Peak = { x: number; y: number; slope: number };
function peaks(seed: number, from: number, to: number, gap: number, yMin: number, yMax: number, slope: number): Peak[] {
  const out: Peak[] = [];
  for (let x = from, i = 0; x < to; i++) {
    out.push({ x, y: yMin + hash(seed + i * 131) * (yMax - yMin), slope: slope * (0.75 + hash(seed + i * 977) * 0.5) });
    x += gap * (0.7 + hash(seed + i * 389) * 0.6);
  }
  return out;
}

type Hit = { top: number; lit: number };
/** Silhouette of a range of peaks, and how much a column faces the light (left flanks are lit). */
function range(list: Peak[], seed: number) {
  return (x: number): Hit => {
    let best = Infinity;
    let lit = 0.5;
    for (const p of list) {
      const t = p.y + Math.abs(x - p.x) * p.slope;
      if (t < best) {
        best = t;
        lit = clamp(0.5 + (p.x - x) * 0.6); // soft edge at the ridge line
      }
    }
    return { top: best + 1.6 * (noise1(x / 2.5, seed) - 0.5) + 2 * (fbm1(x / 14, seed + 1) - 0.5), lit };
  };
}

type Layer = { hit: (x: number) => Hit; seed: number; scale: number; level: number; light: number; tex: number; snow?: number; streaks?: boolean };

const LAYERS: Layer[] = [
  // Nearest first. Forested foothills.
  {
    hit: (x) => ({ top: 82 - 4 * fbm1(x / 22, 3) - 2 * Math.sin(x / 19), lit: 0.5 }),
    seed: 40, scale: 2.5, level: 0.1, light: 0, tex: 0.3,
  },
  // A granite monolith on the left: flat crown, rounded shoulder, sheer face lit from the left.
  {
    hit: (x) => {
      if (x > 90) return { top: Infinity, lit: 0 };
      const crown = 52 + 3 * fbm1(x / 10, 5) + x * 0.05;
      return { top: x < 70 ? crown : crown + 0.12 * (x - 70) ** 2, lit: x > 84 ? 0.1 : 0.85 };
    },
    seed: 20, scale: 10, level: 0.42, light: 0.3, tex: 0.5, streaks: true,
  },
  // A dome on the right with a sheer left face.
  {
    hit: (x) => (x < 214 ? { top: Infinity, lit: 0 } : { top: 56 + 0.012 * (x - 222) ** 2 + 1.2 * noise1(x / 5, 8), lit: x < 219 ? 1 : 0.35 }),
    seed: 30, scale: 9, level: 0.36, light: 0.35, tex: 0.45, streaks: true,
  },
  // Middle range.
  { hit: range(peaks(7, -10, COLS + 10, 34, 60, 68, 0.42), 14), seed: 60, scale: 6, level: 0.2, light: 0.32, tex: 0.3 },
  // Far range: taller, hazier, snow on the upper slopes.
  { hit: range(peaks(3, -6, COLS + 10, 40, 38, 52, 0.5), 11), seed: 50, scale: 7, level: 0.18, light: 0.34, tex: 0.3, snow: 0.38 },
];

const PINES = (() => {
  const out: { x: number; h: number }[] = [];
  let x = 1;
  for (let i = 0; x < COLS; i++) {
    out.push({ x, h: 5 + Math.round(hash(i * 9301 + 7) * 9) });
    x += 3 + Math.round(hash(i * 7919 + 3) * 6);
  }
  return out;
})();

function shade(b: number, dither: number): Cell {
  const v = clamp(b + (dither - 0.5) * 0.08);
  const c = RAMP[Math.round(v * (RAMP.length - 1))]!;
  const t: Tone = v < 0.2 ? "t0" : v < 0.38 ? "t1" : v < 0.56 ? "t2" : v < 0.74 ? "t3" : "t4";
  return { c, t };
}

/** Which cells are mountains or trees (as opposed to sky or grid); the loader grows these upward. */
const TERRAIN: boolean[][] = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => false));

function render(): Cell[][] {
  const g: Cell[][] = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => ({ c: " ", t: "t0" as Tone })));

  for (let y = 0; y < HORIZON; y++) {
    for (let x = 0; x < COLS; x++) {
      const dither = hash(x * 92821 + y * 68917);
      let cell: Cell | null = null;
      for (const L of LAYERS) {
        const { top, lit } = L.hit(x);
        if (y < top) continue;
        const depth = y - top;
        let b = L.level + (lit - 0.5) * L.light * 2 + detail(x, y, L.seed, L.scale) * L.tex;
        if (L.streaks) b += (noise2(x * 0.55, y * 0.045, L.seed + 3) - 0.5) * 0.35; // vertical granite streaks
        b -= clamp(depth / 36) * 0.22; // darker toward the valley
        if (depth < 0.9) b += 0.25; // lit crest
        if (L.snow !== undefined && depth < 14 * L.snow + 4 * noise2(x * 0.3, y * 0.3, 77)) b += 0.4 * L.snow + 0.2;
        cell = shade(b, dither);
        break;
      }
      if (cell) {
        g[y]![x] = cell;
        TERRAIN[y]![x] = true;
        continue;
      }

      // Sky: moon, a few stars, a faint dot lattice.
      const mdx = (x - 236) * CELL_ASPECT;
      const mdy = y - 14;
      const md = Math.hypot(mdx, mdy) / 6;
      if (md < 1) {
        const lit = clamp(Math.sqrt(1 - md * md) * 0.6 - (mdx / 6) * 0.35 - (mdy / 6) * 0.15 + 0.35);
        g[y]![x] = shade(0.3 + lit * 0.7, dither);
        continue;
      }
      if (dither < 0.003 && y < 44) g[y]![x] = { c: dither < 0.001 ? "+" : "*", t: "t3" };
      else if (x % 4 === 0 && y % 3 === 0) g[y]![x] = { c: ".", t: "t0" };
    }
  }

  // Pines on the valley edge, in front of the hills.
  for (const p of PINES) {
    for (let k = 0; k < p.h; k++) {
      const y = HORIZON - p.h + k;
      const half = Math.floor(k * 0.42);
      for (let dx = -half; dx <= half; dx++) {
        const x = p.x + dx;
        if (x < 0 || x >= COLS) continue;
        TERRAIN[y]![x] = true;
        g[y]![x] =
          k === 0 ? { c: "^", t: "t3" }
          : dx === -half ? { c: "/", t: "t2" }
          : dx === half ? { c: "\\", t: "t1" }
          : { c: hash(x * 13 + y * 71) < 0.5 ? ":" : ".", t: "t0" };
      }
    }
  }

  // Valley floor: a perspective grid running to the horizon.
  const below = ROWS - 1 - HORIZON;
  const cx = COLS / 2;
  const SP = 0.9;
  for (let x = 0; x < COLS; x++) g[HORIZON]![x] = { c: "=", t: "g1" };
  for (let k = 1; k <= 7; k++) {
    const d = Math.round((below * 1.15) / k);
    if (d < 1 || d > below) continue;
    for (let x = 0; x < COLS; x++) g[HORIZON + d]![x] = { c: "-", t: d > below * 0.5 ? "g1" : "g0" };
  }
  for (let d = 1; d <= below; d++) {
    const t: Tone = d > below * 0.6 ? "g2" : d > below * 0.3 ? "g1" : "g0";
    const step = (SP * d) / CELL_ASPECT;
    if (step < 2.5) continue; // lines merge near the horizon; the horizon line covers it
    for (let k = -80; k <= 80; k++) {
      const xi = Math.round(cx + k * step);
      const s = Math.abs(k * SP) / CELL_ASPECT; // columns moved per row
      if (s > 3.5 || xi < 0 || xi >= COLS) continue; // near-flat lines read as noise
      g[HORIZON + d]![xi] = { c: s < 0.5 ? "|" : k < 0 ? "/" : "\\", t };
    }
  }
  return g;
}

// ---------- output ----------

export { TONE_COLOR } from "./ascii-tones";

export type Run = { text: string; tone: Tone };

/** The scene as rows of same-tone runs (spaces join the run before them). */
const GRID = render();
export const LANDSCAPE: Run[][] = GRID.map((row) => {
  const runs: Run[] = [];
  for (const cell of row) {
    const last = runs[runs.length - 1];
    if (last && (cell.c === " " || last.tone === cell.t)) last.text += cell.c;
    else runs.push({ text: cell.c, tone: cell.t });
  }
  return runs;
});

const TONE_CODE: Record<Tone, string> = { t0: "0", t1: "1", t2: "2", t3: "3", t4: "4", g0: "a", g1: "b", g2: "c" };

/**
 * A window of the scene for the loading animation, as plain strings so it can be passed from a
 * server component: chars, one tone code per cell, and a kind per cell (m = mountain/tree,
 * g = grid floor, s = sky). `horizon` is the grid's top row inside the window.
 */
export type SceneCrop = { chars: string[]; tones: string[]; kinds: string[]; horizon: number };

export function sceneCrop(x0 = 40, x1 = 240, y0 = 30, y1 = ROWS): SceneCrop {
  const chars: string[] = [];
  const tones: string[] = [];
  const kinds: string[] = [];
  for (let y = y0; y < y1; y++) {
    let c = "", t = "", k = "";
    for (let x = x0; x < x1; x++) {
      const cell = GRID[y]![x]!;
      c += cell.c;
      t += TONE_CODE[cell.t];
      k += y >= HORIZON ? "g" : TERRAIN[y]![x] ? "m" : "s";
    }
    chars.push(c);
    tones.push(t);
    kinds.push(k);
  }
  return { chars, tones, kinds, horizon: HORIZON - y0 };
}
