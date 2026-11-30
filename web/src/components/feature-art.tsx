/** Small line illustrations for the landing grid. Thin strokes on a faint grid, accent used once each. */

function Grid() {
  return (
    <g stroke="#232327" strokeWidth="1">
      {Array.from({ length: 11 }, (_, k) => (
        <line key={`v${k}`} x1={k * 16 + 4} y1="0" x2={k * 16 + 4} y2="96" />
      ))}
      {Array.from({ length: 7 }, (_, k) => (
        <line key={`h${k}`} x1="0" y1={k * 16} x2="168" y2={k * 16} />
      ))}
    </g>
  );
}

const frame = "h-24 w-full";

/** Use: repos scattered by similarity; the ones near your taste light up. */
export function UseArt() {
  const dots: [number, number, boolean][] = [
    [20, 20, false], [36, 68, false], [52, 36, false], [68, 80, false], [100, 22, true], [116, 36, true],
    [108, 52, true], [132, 28, true], [148, 72, false], [84, 60, false], [140, 52, false], [28, 44, false],
  ];
  return (
    <svg viewBox="0 0 168 96" className={frame} aria-hidden="true">
      <Grid />
      <circle cx="118" cy="38" r="28" fill="none" stroke="#337aff" strokeDasharray="2 3" />
      {dots.map(([x, y, hit], k) => (
        <circle key={k} cx={x} cy={y} r={hit ? 3.5 : 2.5} fill={hit ? "#337aff" : "#5a5a63"} />
      ))}
    </svg>
  );
}

/** Contribute: issue lines, each with a difficulty; the ones at your level are marked. */
export function ContributeArt() {
  const rows = [
    { w: 70, d: 2, ok: true },
    { w: 96, d: 4, ok: false },
    { w: 56, d: 1, ok: true },
    { w: 84, d: 3, ok: true },
  ];
  return (
    <svg viewBox="0 0 168 96" className={frame} aria-hidden="true">
      <Grid />
      {rows.map((r, k) => (
        <g key={k} transform={`translate(12 ${14 + k * 20})`}>
          <line x1="0" y1="4" x2={r.w} y2="4" stroke={r.ok ? "#8f8f95" : "#3a3a40"} strokeWidth="2" strokeLinecap="round" />
          {[0, 1, 2, 3, 4].map((n) => (
            <rect
              key={n}
              x={104 + n * 9}
              y="0"
              width="7"
              height="7"
              fill={n < r.d ? (r.ok ? "#337aff" : "#5a5a63") : "none"}
              stroke={n < r.d ? "none" : "#3a3a40"}
            />
          ))}
        </g>
      ))}
    </svg>
  );
}

/** Health: outside issues and PRs over time, with the maintainer's replies arcing back. */
export function HealthArt() {
  const xs = [20, 50, 84, 112, 146];
  return (
    <svg viewBox="0 0 168 96" className={frame} aria-hidden="true">
      <Grid />
      <line x1="8" y1="64" x2="160" y2="64" stroke="#5a5a63" />
      {xs.map((x, k) => (
        <g key={x}>
          <circle cx={x} cy="64" r="3" fill="#8f8f95" />
          {k < xs.length - 1 && (
            <path
              d={`M${x},64 Q${x + 14},${k === 2 ? 22 : 34} ${x + 22},64`}
              fill="none"
              stroke={k === 2 ? "#337aff" : "#5a5a63"}
              strokeWidth="1.3"
            />
          )}
        </g>
      ))}
    </svg>
  );
}

/** Early projects: a small new block with a fresh branch growing out of it. */
export function EarlyArt() {
  return (
    <svg viewBox="0 0 168 96" className={frame} aria-hidden="true">
      <Grid />
      <g stroke="#3a3a40" strokeLinejoin="round">
        <polygon points="64,58 84,48 104,58 84,68" fill="#232327" />
        <polygon points="64,58 84,68 84,80 64,70" fill="#121214" />
        <polygon points="104,58 84,68 84,80 104,70" fill="#18181b" />
      </g>
      <path d="M84,58 C84,38 104,36 112,22" fill="none" stroke="#337aff" strokeWidth="1.5" />
      <circle cx="84" cy="58" r="3" fill="#337aff" />
      <circle cx="112" cy="22" r="4" fill="none" stroke="#337aff" strokeWidth="1.5" />
    </svg>
  );
}
