"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { MODES, type Mode } from "@forklabs/core";
import { getCurrentUser } from "@/lib/auth";
import { getFeedPage, loadProfilePrefs, type FeedFilters, type FeedPage } from "@/lib/feed";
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

/** Save / Not interested / opened a PR (SPEC §6.6). One row per card; the latest action wins. */
export async function recordFeedback(repoId: number, action: "save" | "dismiss" | "contributed"): Promise<{ ok: boolean }> {
  if (!validId(repoId) || !["save", "dismiss", "contributed"].includes(action)) return { ok: false };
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

/** Accept a level suggestion ("Lower Python to Learning?"). Only ever on the user's click. */
export async function applyLevelSuggestion(skill: string, level: 1 | 2 | 3): Promise<{ ok: boolean }> {
  if (![1, 2, 3].includes(level) || !skill || skill.length > 40) return { ok: false };
  const { supabase, userId } = await requireUser();
  const { error } = await supabase
    .from("user_skill_levels")
    .update({ level, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("skill", skill);
  await supabase.from("feed_cache").delete().eq("user_id", userId);
  return { ok: !error };
}

/** "Not now": don't ask about this skill and level again. */
export async function dismissLevelSuggestion(skill: string, level: 1 | 2 | 3): Promise<{ ok: boolean }> {
  if (![1, 2, 3].includes(level) || !skill || skill.length > 40) return { ok: false };
  const { supabase, userId } = await requireUser();
  const { data } = await supabase.from("user_skills").select("dismissed_suggestions").eq("user_id", userId).maybeSingle();
  const list = new Set((data?.dismissed_suggestions as string[] | undefined) ?? []);
  list.add(`${skill.toLowerCase()}:${level}`);
  const { error } = await supabase.from("user_skills").upsert({ user_id: userId, dismissed_suggestions: [...list] }, { onConflict: "user_id" });
  return { ok: !error };
}

/** Next page of the swipe deck (lib/feed.ts getFeedPage). */
export async function loadFeedPage(view: Mode, cursor: number, filters: FeedFilters): Promise<FeedPage | null> {
  if (!MODES.includes(view) || !Number.isSafeInteger(cursor) || cursor < 0) return null;
  const clean = (xs: unknown) => (Array.isArray(xs) ? xs.filter((x): x is string => typeof x === "string" && x.length <= 60).slice(0, 20) : []);
  const user = await getCurrentUser();
  const supabase = await createClient();
  const loaded = await loadProfilePrefs(supabase, user.id, (await headers()).get("user-agent"));
  if (!loaded) return null;
  return getFeedPage(supabase, user.id, user.githubLogin, view, loaded.prefs, cursor, { langs: clean(filters?.langs), topics: clean(filters?.topics) });
}
