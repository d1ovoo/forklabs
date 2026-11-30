"use server";

import { redirect } from "next/navigation";
import {
  MAX_LEVEL_ROWS,
  MODES,
  SWIPE_ROUND_SIZE,
  TOPIC_CHIPS,
  cosine,
  fromPgVector,
  interestVector,
  mean,
  mmr,
  normalize,
  toPgVector,
  type Mode,
  type SkillLevel,
} from "@forklabs/core";
import { createClient } from "@/lib/supabase/server";

export type SwipeRepo = {
  id: number;
  fullName: string;
  description: string | null;
  language: string | null;
  stars: number;
  topics: string[];
  isEarly: boolean;
};

async function requireUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");
  return { supabase, userId };
}

const CHIP_IDS = new Set(TOPIC_CHIPS.map((c) => c.id));
const CANDIDATES = 60;

/** ~10 real pool repos close to the chosen topics, kept diverse with MMR (SPEC §3 Step 1). */
export async function getSwipeDeck(chipIds: string[]): Promise<SwipeRepo[]> {
  const { supabase, userId } = await requireUser();
  const ids = chipIds.filter((id) => CHIP_IDS.has(id));
  const { data: prefs } = await supabase.from("profiles").select("content_langs").eq("id", userId).maybeSingle();

  const { data: chips } = await supabase
    .from("topic_chips")
    .select("id, embedding")
    .in("id", ids.length ? ids : [...CHIP_IDS]);
  const vecs = (chips ?? []).map((c) => fromPgVector(c.embedding)).filter((v): v is number[] => !!v);
  const centre = mean(vecs);
  if (!centre) return [];

  const query = normalize(centre);
  const { data, error } = await supabase.rpc("match_repos", {
    query: toPgVector(query),
    match_count: CANDIDATES,
    content_langs: (prefs?.content_langs as string[] | undefined) ?? ["en"],
  });
  if (error || !data) return [];

  type Row = { id: number; full_name: string; description: string | null; primary_lang: string | null; stars: number; topics: string[]; is_early: boolean; embedding: string };
  const rows = (data as Row[]).map((r) => ({ ...r, embedding: fromPgVector(r.embedding) ?? [] }));
  return mmr(rows, (r) => cosine(r.embedding, query), SWIPE_ROUND_SIZE).map((r) => ({
    id: r.id,
    fullName: r.full_name,
    description: r.description,
    language: r.primary_lang,
    stars: r.stars,
    topics: r.topics.slice(0, 4),
    isEarly: r.is_early,
  }));
}

export type OnboardingInput = {
  chips: string[];
  freeText: string;
  swipes: Record<string, boolean>;
  skills: { name: string; level: SkillLevel; kind: "confirmed" | "learning" }[];
  mode: Mode;
};

export type OnboardingResult = { ok: false; error: string };

async function embedText(supabase: Awaited<ReturnType<typeof createClient>>, text: string): Promise<number[] | null> {
  if (!text.trim()) return null;
  const { data, error } = await supabase.functions.invoke<{ embeddings: number[][] }>("embed", { body: { texts: [text] } });
  if (error || !data?.embeddings?.[0]) return null; // free text is optional; don't block onboarding on it
  return data.embeddings[0];
}

export async function completeOnboarding(input: OnboardingInput): Promise<OnboardingResult> {
  const { supabase, userId } = await requireUser();

  // Validate everything that came from the client.
  const chips = [...new Set(input.chips)].filter((id) => CHIP_IDS.has(id));
  const freeText = input.freeText.trim().slice(0, 500);
  const swipeEntries = Object.entries(input.swipes)
    .filter(([id, v]) => /^\d+$/.test(id) && typeof v === "boolean")
    .slice(0, 50);
  const skills = input.skills
    .filter((s) => typeof s.name === "string" && s.name.trim() && [1, 2, 3].includes(s.level) && ["confirmed", "learning"].includes(s.kind))
    .map((s) => ({ ...s, name: s.name.trim().slice(0, 40) }))
    .slice(0, MAX_LEVEL_ROWS + 10);
  if (!MODES.includes(input.mode)) return { ok: false, error: "Choose how you want to use forklabs." };

  // Gather the vectors.
  const { data: chipRows } = chips.length
    ? await supabase.from("topic_chips").select("embedding").in("id", chips)
    : { data: [] };
  const swipeIds = swipeEntries.map(([id]) => Number(id));
  const { data: interests } = await supabase.from("user_interests").select("starred_repo_ids").eq("user_id", userId).maybeSingle();
  const starredIds: number[] = (interests?.starred_repo_ids as number[] | undefined) ?? [];
  const lookupIds = [...new Set([...swipeIds, ...starredIds])];
  const { data: repoRows } = lookupIds.length
    ? await supabase.from("repos").select("id, embedding").in("id", lookupIds).not("embedding", "is", null)
    : { data: [] };
  const repoVec = new Map((repoRows ?? []).map((r) => [Number(r.id), fromPgVector(r.embedding)]));
  const vecOf = (id: number) => repoVec.get(id) ?? null;
  const text = await embedText(supabase, freeText);

  const vec = interestVector({
    chips: (chipRows ?? []).map((c) => fromPgVector(c.embedding)).filter((v): v is number[] => !!v),
    swipeYes: swipeEntries.filter(([, v]) => v).map(([id]) => vecOf(Number(id))).filter((v): v is number[] => !!v),
    swipeNo: swipeEntries.filter(([, v]) => !v).map(([id]) => vecOf(Number(id))).filter((v): v is number[] => !!v),
    text,
    starred: starredIds.map(vecOf).filter((v): v is number[] => !!v),
  });

  const now = new Date().toISOString();
  const writes = await Promise.all([
    supabase.from("user_interests").upsert(
      {
        user_id: userId,
        chips,
        free_text: freeText || null,
        swipes: Object.fromEntries(swipeEntries),
        interest_vec: vec ? toPgVector(vec) : null,
        updated_at: now,
      },
      { onConflict: "user_id" },
    ),
    supabase.from("user_skills").upsert(
      {
        user_id: userId,
        want_to_learn: skills.filter((s) => s.kind === "learning").map((s) => s.name),
        confirmed: true,
        updated_at: now,
      },
      { onConflict: "user_id" },
    ),
    supabase.from("user_skill_levels").delete().eq("user_id", userId),
  ]);
  const levels = await supabase
    .from("user_skill_levels")
    .insert(skills.map((s) => ({ user_id: userId, skill: s.name, level: s.level, kind: s.kind, updated_at: now })));
  const profile = await supabase.from("profiles").update({ mode: input.mode }).eq("id", userId);

  const failed = [...writes, levels, profile].find((r) => r.error);
  if (failed?.error) return { ok: false, error: "Saving your setup failed. Try again in a moment." };
  redirect("/feed");
}
