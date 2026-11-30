/**
 * Enrichment (SPEC §5 step 3): README text and language shares, only for repos entering the
 * pool or whose README changed. Batched with aliases because each repo's README path differs.
 */
import { config } from "../config";
import { chunk, log, mapLimit } from "../util";
import { graphql } from "./client";

export type Enriched = { readmeText: string | null; langs: Record<string, number>; primaryLang: string | null };

type Raw = {
  readme: { text: string | null; isBinary: boolean } | null;
  primaryLanguage: { name: string } | null;
  languages: { totalSize: number; edges: { size: number; node: { name: string } }[] };
} | null;

function buildQuery(items: { nodeId: string; readmePath: string }[]) {
  const parts = items.map(
    (it, i) => `r${i}: node(id: ${JSON.stringify(it.nodeId)}) {
      ... on Repository {
        readme: object(expression: ${JSON.stringify(`HEAD:${it.readmePath}`)}) { ... on Blob { text isBinary } }
        primaryLanguage { name }
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) { totalSize edges { size node { name } } }
      }
    }`,
  );
  return `query { rateLimit { cost remaining } ${parts.join("\n")} }`;
}

function toEnriched(raw: Raw): Enriched | null {
  if (!raw) return null;
  const total = raw.languages.totalSize || 1;
  const langs: Record<string, number> = {};
  for (const e of raw.languages.edges) langs[e.node.name] = Math.round((e.size / total) * 1000) / 1000;
  return {
    readmeText: raw.readme && !raw.readme.isBinary ? raw.readme.text : null,
    langs,
    primaryLang: raw.primaryLanguage?.name ?? null,
  };
}

async function enrichBatch(items: { nodeId: string; readmePath: string }[]): Promise<Map<string, Enriched>> {
  const out = new Map<string, Enriched>();
  try {
    const res = await graphql<Record<string, Raw>>(buildQuery(items), {});
    items.forEach((it, i) => {
      const e = toEnriched(res.data?.[`r${i}`] ?? null);
      if (e) out.set(it.nodeId, e);
    });
  } catch (err) {
    if (items.length > 2) {
      const mid = Math.ceil(items.length / 2);
      const [a, b] = await Promise.all([enrichBatch(items.slice(0, mid)), enrichBatch(items.slice(mid))]);
      return new Map([...a, ...b]);
    }
    log("enrich", `batch of ${items.length} failed`, { error: String(err).slice(0, 200) });
  }
  return out;
}

export async function enrichRepos(items: { nodeId: string; readmePath: string }[]) {
  const out = new Map<string, Enriched>();
  const batches = chunk(items, config.enrich.batchSize);
  let done = 0;
  await mapLimit(batches, config.enrich.concurrency, async (b) => {
    for (const [k, v] of await enrichBatch(b)) out.set(k, v);
    if (++done % 25 === 0) log("enrich", `${done}/${batches.length} batches`);
  });
  return out;
}
