"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

const REASONS = ["topic", "language", "too_hard", "inactive"] as const;
export type DismissReason = (typeof REASONS)[number];

async function requireUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");
  return { supabase, userId };
}

const validId = (id: number) => Number.isSafeInteger(id) && id > 0;

/** Save / Not interested (SPEC §6.6). One row per card; the latest action wins. */
export async function recordFeedback(repoId: number, action: "save" | "dismiss"): Promise<{ ok: boolean }> {
  if (!validId(repoId) || !["save", "dismiss"].includes(action)) return { ok: false };
  const { supabase, userId } = await requireUser();
  await supabase.from("feedback").delete().eq("user_id", userId).eq("repo_id", repoId).is("issue_id", null);
  const { error } = await supabase.from("feedback").insert({ user_id: userId, repo_id: repoId, action });
  return { ok: !error };
}

/** Optional "why not" after Not interested. */
export async function recordDismissReason(repoId: number, reason: DismissReason): Promise<{ ok: boolean }> {
  if (!validId(repoId) || !REASONS.includes(reason)) return { ok: false };
  const { supabase, userId } = await requireUser();
  const { error } = await supabase
    .from("feedback")
    .update({ reason })
    .eq("user_id", userId)
    .eq("repo_id", repoId)
    .eq("action", "dismiss");
  return { ok: !error };
}

export async function removeSaved(repoId: number): Promise<{ ok: boolean }> {
  if (!validId(repoId)) return { ok: false };
  const { supabase, userId } = await requireUser();
  const { error } = await supabase.from("feedback").delete().eq("user_id", userId).eq("repo_id", repoId).eq("action", "save");
  return { ok: !error };
}
