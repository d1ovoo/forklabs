/**
 * gte-small embeddings (384 dims), mean-pooled and L2-normalised: the same model and pooling
 * the query-time Edge Function uses, so the vectors are comparable.
 */
import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { EMBEDDING_DIMS } from "@forklabs/core";
import { fileURLToPath } from "node:url";
import { config } from "./config";
import { chunk, log } from "./util";

env.cacheDir = fileURLToPath(new URL("../.cache/models", import.meta.url));

let extractor: FeatureExtractionPipeline | null = null;

async function getExtractor() {
  extractor ??= (await pipeline("feature-extraction", config.embed.model, {
    dtype: config.embed.dtype,
  })) as FeatureExtractionPipeline;
  return extractor;
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  const model = await getExtractor();
  const out: number[][] = [];
  const batches = chunk(texts, config.embed.batchSize);
  const started = Date.now();
  for (const [i, batch] of batches.entries()) {
    const tensor = await model(batch, { pooling: "mean", normalize: true });
    const rows = tensor.tolist() as number[][];
    for (const v of rows) {
      if (v.length !== EMBEDDING_DIMS) throw new Error(`Expected ${EMBEDDING_DIMS} dims, got ${v.length}`);
      out.push(v.map((x) => Math.round(x * 1e6) / 1e6));
    }
    if ((i + 1) % 20 === 0) {
      const rate = (out.length / ((Date.now() - started) / 1000)).toFixed(1);
      log("embed", `${out.length}/${texts.length}`, { perSecond: rate });
    }
  }
  return out;
}
