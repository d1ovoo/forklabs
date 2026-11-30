import "server-only";
import { fromPgVector, interestVector, rocchio, toPgVector, type FeedbackSignal } from "@forklabs/core";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function embedText(supabase: Supabase, text: string): Promise<number[] | null> {
  if (!text.trim()) return null;
  const { data, error } = await supabase.functions.invoke<{ embeddings: number[][] }>("embed", { body: { texts: [text] } });
  if (error || !data?.embeddings?.[0]) return null; // free text is optional; never block on it
  return data.embeddings[0];
}

/**
 * Recompute a user's interest vector from what they told us (SPEC §3: chips, swipes, free text,
 * stars), then replay all their feedback (SPEC §6.6), so editing topics never throws away what
 * forklabs has learned. Bumps updated_at, which rebuilds today's feed.
 */
export async function rebuildInterest(supabase: Supabase, userId: string): Promise<boolean> {
  const { data: me } = await supabase
    .from("user_interests")
    .select("chips, free_text, swipes, starred_repo_ids")
    .eq("user_id", userId)
    .maybeSingle();
  const chips = (me?.chips as string[] | undefined) ?? [];
  const swipes = Object.entries((me?.swipes as Record<string, boolean> | undefined) ?? {});
  const starred = ((me?.starred_repo_ids as number[] | undefined) ?? []).map(Number);

  const { data: feedback } = await supabase
    .from("feedback")
    .select("repo_id, action, reason, created_at")
    .eq("user_id", userId)
    .order("created_at");
  const repoIds = [...new Set([...swipes.map(([id]) => Number(id)), ...starred, ...(feedback ?? []).map((f) => Number(f.repo_id))])];

  const [{ data: chipRows }, { data: repoRows }, text] = await Promise.all([
    chips.length ? supabase.from("topic_chips").select("id, embedding").in("id", chips) : Promise.resolve({ data: [] }),
    repoIds.length ? supabase.from("repos").select("id, embedding").in("id", repoIds).not("embedding", "is", null) : Promise.resolve({ data: [] }),
    embedText(supabase, (me?.free_text as string | null) ?? ""),
  ]);
  const chipVecs = (chipRows ?? []).map((c) => ({ id: c.id as string, vec: fromPgVector(c.embedding) })).filter((c): c is { id: string; vec: number[] } => !!c.vec);
  const vecOf = new Map((repoRows ?? []).map((r) => [Number(r.id), fromPgVector(r.embedding)]));
  const has = (v: number[] | null | undefined): v is number[] => !!v;

  const base = interestVector({
    chips: chipVecs.map((c) => c.vec),
    swipeYes: swipes.filter(([, v]) => v).map(([id]) => vecOf.get(Number(id))).filter(has),
    swipeNo: swipes.filter(([, v]) => !v).map(([id]) => vecOf.get(Number(id))).filter(has),
    text,
    starred: starred.map((id) => vecOf.get(id)).filter(has),
  });

  const signals: FeedbackSignal[] = [];
  for (const f of feedback ?? []) {
    const vec = vecOf.get(Number(f.repo_id));
    if (!vec) continue;
    let topicDislike: number[] | null = null;
    if (f.reason === "topic" && chipVecs.length) {
      topicDislike = chipVecs.reduce((best, c) => (dotSim(c.vec, vec) > dotSim(best, vec) ? c.vec : best), chipVecs[0]!.vec);
    }
    signals.push({ action: f.action as FeedbackSignal["action"], embedding: vec, topicDislike });
  }
  const vec = rocchio(base, signals);
  const last = feedback?.[feedback.length - 1]?.created_at ?? null;

  const { error } = await supabase
    .from("user_interests")
    .update({ interest_vec: vec ? toPgVector(vec) : null, feedback_applied_at: last, updated_at: new Date().toISOString() })
    .eq("user_id", userId);
  return !error;
}

const dotSim = (a: readonly number[], b: readonly number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
