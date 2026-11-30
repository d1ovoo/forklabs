// forklabs: query-time embeddings (docs/SPEC.md §3). gte-small, mean-pooled and normalised,
// the same model and pooling the pipeline uses for READMEs, so the vectors are comparable.
// JWT verification is on: only signed-in users (or the service role) can call it.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const session = new Supabase.ai.Session("gte-small");
const MAX_TEXTS = 4; // the free tier caps CPU time per request
const MAX_CHARS = 2000;

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  let texts: unknown;
  try {
    ({ texts } = await req.json());
  } catch {
    return Response.json({ error: "Body must be JSON: { texts: string[] }" }, { status: 400 });
  }
  if (!Array.isArray(texts) || texts.length === 0 || texts.length > MAX_TEXTS || !texts.every((t) => typeof t === "string")) {
    return Response.json({ error: `texts must be 1–${MAX_TEXTS} strings` }, { status: 400 });
  }
  const embeddings: number[][] = [];
  for (const t of texts as string[]) {
    const v = await session.run(t.slice(0, MAX_CHARS), { mean_pool: true, normalize: true });
    embeddings.push(Array.from(v as number[]));
  }
  return Response.json({ embeddings });
});
