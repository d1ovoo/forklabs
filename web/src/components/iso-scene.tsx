/**
 * Isometric "repo city": repos are blocks, contributor/branch lines connect them, and one
 * branch forks off to a floating green block (the PR you could open). Pure SVG, no images.
 */

type Block = {
  /** Grid position and footprint, in cells. */
  i: number;
  j: number;
  wi?: number;
  wj?: number;
  /** Height in px. */
  h: number;
  /** Draw a few "code lines" on the top face. */
  lines?: number;
  float?: "a" | "b";
};

type Scene = {
  blocks: Block[];
  /** Pairs of block indexes joined by a branch line. */
  links: [number, number][];
  /** The fork: leaves block `from`, ends at a floating accent block. */
  fork: { from: number; i: number; j: number; z: number; label?: string };
};

const HALF = 34; // half tile width
const QUARTER = 17; // half tile height
const GAP = 0.12;

function pt(i: number, j: number, z: number): [number, number] {
  return [(i - j) * HALF, (i + j) * QUARTER - z];
}
const poly = (pts: [number, number][]) => pts.map((p) => p.map((n) => n.toFixed(1)).join(",")).join(" ");

function blockFaces(b: Block) {
  const i0 = b.i + GAP;
  const j0 = b.j + GAP;
  const i1 = b.i + (b.wi ?? 1) - GAP;
  const j1 = b.j + (b.wj ?? 1) - GAP;
  return {
    top: [pt(i0, j0, b.h), pt(i1, j0, b.h), pt(i1, j1, b.h), pt(i0, j1, b.h)] as [number, number][],
    left: [pt(i0, j1, b.h), pt(i1, j1, b.h), pt(i1, j1, 0), pt(i0, j1, 0)] as [number, number][],
    right: [pt(i1, j0, b.h), pt(i1, j1, b.h), pt(i1, j1, 0), pt(i1, j0, 0)] as [number, number][],
    center: pt(b.i + (b.wi ?? 1) / 2, b.j + (b.wj ?? 1) / 2, b.h),
    i0,
    j0,
    i1,
  };
}

export const HERO_SCENE: Scene = {
  blocks: [
    { i: 1, j: 0, wi: 2, h: 14, lines: 3 },
    { i: 4, j: 0, h: 22, float: "b" },
    { i: 0, j: 2, h: 24, lines: 2 },
    { i: 2, j: 2, h: 34 },
    { i: 4, j: 2, wj: 2, h: 12, lines: 3 },
    { i: 0, j: 4, wj: 2, h: 10, lines: 2 },
    { i: 2, j: 4, wi: 2, h: 18 },
    { i: 6, j: 1, h: 16, lines: 2 },
    { i: 2, j: 6, h: 26, float: "a" },
    { i: 5, j: 5, h: 14, lines: 2 },
  ],
  links: [
    [2, 3],
    [0, 3],
    [3, 6],
    [6, 8],
    [3, 4],
    [4, 7],
    [6, 9],
  ],
  fork: { from: 3, i: 3.6, j: -0.4, z: 120, label: "your PR" },
};

export const COMPACT_SCENE: Scene = {
  blocks: [
    { i: 0, j: 0, wi: 2, h: 14, lines: 3 },
    { i: 0, j: 2, h: 22, lines: 2 },
    { i: 2, j: 1, h: 30 },
    { i: 2, j: 3, wi: 2, h: 12, lines: 2 },
    { i: 4, j: 0, h: 18, lines: 2 },
    { i: 1, j: 4, h: 10 },
  ],
  links: [
    [1, 2],
    [0, 2],
    [2, 3],
    [2, 4],
    [3, 5],
  ],
  fork: { from: 2, i: 3.5, j: -0.6, z: 100, label: "your PR" },
};

export function IsoScene({
  scene,
  className,
  title,
}: {
  scene: Scene;
  className?: string;
  title: string;
}) {
  const faces = scene.blocks.map(blockFaces);
  const order = scene.blocks
    .map((b, idx) => ({ idx, depth: b.i + (b.wi ?? 1) + b.j + (b.wj ?? 1) }))
    .sort((a, b) => a.depth - b.depth)
    .map((o) => o.idx);

  const forkBlock: Block = { i: scene.fork.i, j: scene.fork.j, h: 10 };
  const fb = blockFaces(forkBlock);
  const lift = (p: [number, number]): [number, number] => [p[0], p[1] - scene.fork.z];
  const forkTop = fb.top.map(lift);
  const forkLeft = fb.left.map(lift);
  const forkRight = fb.right.map(lift);
  const forkCenter = lift(fb.center);
  const from = faces[scene.fork.from]!.center;

  // A git-style branch: rise from the source block, then bend over to the new block.
  const ctrlY = from[1] - scene.fork.z * 0.85;
  const forkPath = `M${from[0]},${from[1]} C${from[0]},${ctrlY} ${forkCenter[0]},${forkCenter[1] + 50} ${forkCenter[0]},${forkCenter[1]}`;

  // Fit the viewBox to everything drawn.
  const all = [...faces.flatMap((f) => [...f.top, ...f.left, ...f.right]), ...forkTop, ...forkLeft, ...forkRight];
  const pad = 36;
  const labelRight = scene.fork.label ? forkCenter[0] + HALF + 10 + scene.fork.label.length * 8 : -Infinity;
  const minX = Math.min(...all.map((p) => p[0])) - pad;
  const maxX = Math.max(...all.map((p) => p[0]), labelRight) + pad;
  const minY = Math.min(...all.map((p) => p[1])) - pad;
  const maxY = Math.max(...all.map((p) => p[1])) + pad;

  return (
    <svg
      viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`}
      className={className}
      overflow="visible"
      role="img"
      aria-label={title}
    >
      <defs>
        <radialGradient id="iso-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#3ddc97" stopOpacity="0.32" />
          <stop offset="60%" stopColor="#3ddc97" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#3ddc97" stopOpacity="0" />
        </radialGradient>
        <filter id="iso-blur" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>

      <ellipse cx={forkCenter[0]} cy={forkCenter[1]} rx="120" ry="80" fill="url(#iso-glow)" />

      {order.map((idx) => {
        const b = scene.blocks[idx]!;
        const f = faces[idx]!;
        const cls = b.float === "a" ? "float-a" : b.float === "b" ? "float-b" : undefined;
        return (
          <g key={idx} className={cls} stroke="#3a3a40" strokeWidth="1" strokeLinejoin="round">
            <polygon points={poly(f.left)} fill="#121214" />
            <polygon points={poly(f.right)} fill="#18181b" />
            <polygon points={poly(f.top)} fill="#232327" />
            {Array.from({ length: b.lines ?? 0 }, (_, k) => {
              const jj = f.j0 + 0.22 + k * 0.17;
              const len = [0.55, 0.35, 0.45][k % 3]! * ((b.wi ?? 1) > 1 ? 1.8 : 1);
              const a = pt(f.i0 + 0.18, jj, b.h);
              const c = pt(Math.min(f.i0 + 0.18 + len, f.i1 - 0.12), jj, b.h);
              return <line key={k} x1={a[0]} y1={a[1]} x2={c[0]} y2={c[1]} stroke="#4a4a52" strokeLinecap="round" />;
            })}
          </g>
        );
      })}

      {/* Branch lines between repos */}
      <g stroke="#5a5a63" strokeWidth="1.2" fill="none" strokeDasharray="3 4">
        {scene.links.map(([a, b]) => {
          const p = faces[a]!.center;
          const q = faces[b]!.center;
          return <line key={`${a}-${b}`} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} />;
        })}
      </g>
      <g fill="#8f8f95">
        {faces.map((f, idx) =>
          scene.links.some(([a, b]) => a === idx || b === idx) ? (
            <circle key={idx} cx={f.center[0]} cy={f.center[1]} r="2.6" />
          ) : null,
        )}
      </g>

      {/* The fork */}
      <path d={forkPath} stroke="#3ddc97" strokeWidth="1.6" fill="none" className="draw-fork" style={{ ["--len" as string]: 400 }} />
      <circle cx={from[0]} cy={from[1]} r="4" fill="#3ddc97" />
      <g className="float-a">
        <polygon points={poly(forkTop)} fill="#3ddc97" opacity="0.35" filter="url(#iso-blur)" className="pulse-node" />
        <g stroke="#3ddc97" strokeWidth="1.2" strokeLinejoin="round">
          <polygon points={poly(forkLeft)} fill="#0f2a1e" />
          <polygon points={poly(forkRight)} fill="#123524" />
          <polygon points={poly(forkTop)} fill="#1a4a33" />
        </g>
        {scene.fork.label ? (
          <text
            x={forkCenter[0] + HALF + 10}
            y={forkCenter[1] + 4}
            fill="#3ddc97"
            fontSize="11"
            letterSpacing="0.08em"
            style={{ fontFamily: "var(--font-geist-mono), monospace", textTransform: "uppercase" }}
          >
            {scene.fork.label}
          </text>
        ) : null}
      </g>
    </svg>
  );
}
