"use client";

/**
 * Loading animation: the hero's ASCII valley builds itself. The grid floor draws out from the
 * centre, the mountains rise row by row behind a bright build edge, then the sky fills in. It
 * holds, dissolves, and starts again for as long as the page is loading.
 * The scene comes from the server (sceneCrop), so the client never computes the landscape.
 */
import { useEffect, useRef } from "react";
import type { SceneCrop } from "@/lib/ascii-landscape";
import { CODE_TONE, TONE_COLOR } from "@/lib/ascii-tones";

const NOISE = "#%@*+=/\\|";
const FRAME_MS = 33;
const EDGE_MS = 110; // how long a cell shows its build glyph before settling
const HOLD_UNTIL = 3600;
const DISSOLVE_MS = 450;
const CYCLE = HOLD_UNTIL + DISSOLVE_MS + 150;

const CSS = Object.entries(TONE_COLOR)
  .map(([t, c]) => `.ascii-loader .${t}{color:${c}}`)
  .join("") + `.ascii-loader .edge{color:#9cc2ff}`;

/** Deterministic 0–1 noise per cell / column. */
function h(n: number) {
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function colNoise(x: number) {
  const i = Math.floor(x / 9);
  const f = x / 9 - i;
  const s = f * f * (3 - 2 * f);
  return h(i + 11) * (1 - s) + h(i + 12) * s;
}

/** When (ms into the cycle) each cell appears; Infinity for blank cells. */
function schedule(scene: SceneCrop): Float32Array[] {
  const width = scene.chars[0]?.length ?? 0;
  const cx = width / 2;
  return scene.chars.map((row, y) => {
    const out = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      if (row[x] === " ") {
        out[x] = Infinity;
        continue;
      }
      const kind = scene.kinds[y]![x];
      if (kind === "g") out[x] = (Math.abs(x - cx) / cx) * 520 + (y - scene.horizon) * 22;
      else if (kind === "m") out[x] = 560 + (scene.horizon - y) * 48 + colNoise(x) * 420 + h(x * 31 + y * 977) * 60;
      else out[x] = 2300 + h(x * 7 + y * 1031) * 700;
    }
    return out;
  });
}

function frameHtml(scene: SceneCrop, at: Float32Array[], t: number): string {
  let html = "";
  for (let y = 0; y < scene.chars.length; y++) {
    const chars = scene.chars[y]!;
    const tones = scene.tones[y]!;
    const row = at[y]!;
    let cls = "";
    let run = "";
    for (let x = 0; x < chars.length; x++) {
      const start = row[x]!;
      let c = " ";
      let k = cls || "t0";
      const gone = t > HOLD_UNTIL && h(x * 131 + y * 7919) < (t - HOLD_UNTIL) / DISSOLVE_MS;
      if (t >= start && !gone) {
        if (t - start < EDGE_MS) {
          c = NOISE[(x * 7 + y * 13 + Math.floor(t / 60)) % NOISE.length]!;
          k = "edge";
        } else {
          c = chars[x]!;
          k = CODE_TONE[tones[x]!] ?? "t0";
        }
      }
      if (c === " ") k = cls || k; // spaces join the current run
      if (k !== cls) {
        if (run) html += `<span class="${cls}">${run}</span>`;
        run = "";
        cls = k;
      }
      run += c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c;
    }
    if (run) html += `<span class="${cls}">${run}</span>`;
    html += "\n";
  }
  return html;
}

export function AsciiLoader({ scene, label = "Ranking today's picks", className = "" }: { scene: SceneCrop; label?: string; className?: string }) {
  const pre = useRef<HTMLPreElement>(null);
  const dots = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = pre.current;
    if (!el) return;
    const at = schedule(scene);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.innerHTML = frameHtml(scene, at, HOLD_UNTIL - 1);
      return;
    }
    const t0 = performance.now();
    let last = 0;
    let raf = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < FRAME_MS) return;
      last = now;
      const t = (now - t0) % CYCLE;
      el.innerHTML = frameHtml(scene, at, t);
      if (dots.current) dots.current.textContent = ".".repeat(1 + (Math.floor((now - t0) / 400) % 3));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [scene]);

  const cols = scene.chars[0]?.length ?? 1;
  return (
    <div role="status" className={`flex flex-col items-center ${className}`}>
      <style>{CSS}</style>
      <div className="w-full [container-type:inline-size]">
        <pre
          ref={pre}
          aria-hidden
          className="ascii-loader mx-auto w-max select-none font-mono"
          style={{ fontSize: `min(7px, calc(100cqw / ${cols * 0.6}))`, lineHeight: 1, height: `calc(${scene.chars.length} * min(7px, calc(100cqw / ${cols * 0.6})))` }}
        />
      </div>
      <p className="mt-4 font-mono text-[12.5px] text-muted">
        {label}
        <span ref={dots} className="inline-block w-[2ch] text-left">...</span>
      </p>
    </div>
  );
}
