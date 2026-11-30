/**
 * Keep public.topic_chips in sync with packages/core/chips.ts, embedding any chip whose
 * description is new or changed (same gte-small model as READMEs).
 */
import { TOPIC_CHIPS } from "@forklabs/core";
import type { Db } from "./db";
import { embedTexts } from "./embed";
import { log } from "./util";

export async function syncChips(db: Db) {
  const { data, error } = await db.from("topic_chips").select("id, description, embedding");
  if (error) throw new Error(`read chips: ${error.message}`);
  const current = new Map((data ?? []).map((r) => [r.id as string, r as { description: string; embedding: string | null }]));
  const stale = TOPIC_CHIPS.filter((c) => {
    const row = current.get(c.id);
    return !row || row.description !== c.description || !row.embedding;
  });
  const vectors = stale.length ? await embedTexts(stale.map((c) => c.description)) : [];
  const rows = TOPIC_CHIPS.map((c, i) => {
    const k = stale.indexOf(c);
    return {
      id: c.id,
      label: c.label,
      description: c.description,
      sort: i + 1,
      ...(k >= 0 ? { embedding: `[${vectors[k]!.join(",")}]` } : {}),
    };
  });
  // Upsert in two groups so rows without a new vector keep their stored one.
  const withVec = rows.filter((r) => "embedding" in r);
  const without = rows.filter((r) => !("embedding" in r));
  for (const batch of [withVec, without]) {
    if (!batch.length) continue;
    const res = await db.from("topic_chips").upsert(batch, { onConflict: "id" });
    if (res.error) throw new Error(`upsert chips: ${res.error.message}`);
  }
  const removed = [...current.keys()].filter((id) => !TOPIC_CHIPS.some((c) => c.id === id));
  if (removed.length) await db.from("topic_chips").delete().in("id", removed);
  log("chips", `${TOPIC_CHIPS.length} chips, ${stale.length} embedded`, { removed: removed.length });
}
