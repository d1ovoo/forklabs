/**
 * forkable nightly pipeline (docs/SPEC.md §5). Run with `pnpm pipeline`.
 *
 * Stages are implemented in build order (SPEC §9). Until then this entry point only
 * lists them, so the workspace, CI and env wiring can be exercised end to end.
 */
import { CANDIDATE_POOL_CAP, EMBEDDING_MODEL } from "@forkable/core";

const stages = [
  { name: "ingest", step: 2, what: "stream yesterday's 24 GH Archive hours into rolling per-repo aggregates" },
  { name: "candidate-pool", step: 2, what: `popular or small-and-alive repos, capped at ${CANDIDATE_POOL_CAP.toLocaleString("en")}` },
  { name: "enrich", step: 2, what: `clean READMEs and embed with ${EMBEDDING_MODEL}` },
  { name: "health", step: 5, what: "activity, maintainer response, outside PR rates, early-project flag" },
  { name: "issue-scoring", step: 6, what: "batched LLM scoring of open issues, cached until they change" },
  { name: "feeds", step: 7, what: "precompute each active user's top feed into feed_cache" },
] as const;

console.log("forkable pipeline: no stages implemented yet.\n");
for (const s of stages) {
  console.log(`  [step ${s.step}] ${s.name.padEnd(14)} ${s.what}`);
}
