/** Small dense-vector helpers for 384-dim embeddings. No scoring weights here (see scoring.ts). */
export type Vec = readonly number[];

export function dot(a: Vec, b: Vec): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

export function norm(a: Vec): number {
  return Math.sqrt(dot(a, a));
}

/** Unit-length copy; a zero vector stays zero. */
export function normalize(a: Vec): number[] {
  const n = norm(a);
  return n === 0 ? [...a] : a.map((x) => x / n);
}

export function cosine(a: Vec, b: Vec): number {
  const d = norm(a) * norm(b);
  return d === 0 ? 0 : dot(a, b) / d;
}

export function mean(vs: readonly Vec[]): number[] | null {
  if (vs.length === 0) return null;
  const out = new Array<number>(vs[0]!.length).fill(0);
  for (const v of vs) for (let i = 0; i < v.length; i++) out[i]! += v[i]!;
  return out.map((x) => x / vs.length);
}

/** a·wa + b·wb + …, skipping nulls. */
export function weightedSum(parts: readonly [Vec | null, number][]): number[] | null {
  let out: number[] | null = null;
  for (const [v, w] of parts) {
    if (!v) continue;
    out ??= new Array<number>(v.length).fill(0);
    for (let i = 0; i < v.length; i++) out[i]! += v[i]! * w;
  }
  return out;
}

/** pgvector text form "[0.1,0.2,…]" ↔ number[]. */
export const toPgVector = (v: Vec) => `[${v.join(",")}]`;
export const fromPgVector = (s: string | number[] | null): number[] | null =>
  s === null ? null : Array.isArray(s) ? s : (JSON.parse(s) as number[]);
