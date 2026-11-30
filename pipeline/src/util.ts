export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Run `fn` over `items` with at most `concurrency` in flight. Results keep input order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export function log(stage: string, message: string, extra?: Record<string, unknown>) {
  const ts = new Date().toISOString().slice(11, 19);
  console.log(`${ts} [${stage}] ${message}${extra ? " " + JSON.stringify(extra) : ""}`);
}
