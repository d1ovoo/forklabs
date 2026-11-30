"use server";

import { redirect } from "next/navigation";
import { CONTENT_LANGS, DISCOVERY_PENALTY, MODES, PLATFORMS, TOPIC_CHIPS, type Mode } from "@forklabs/core";
import { createClient } from "@/lib/supabase/server";
import { rebuildInterest } from "@/lib/interest";

const LANG_IDS = new Set<string>(CONTENT_LANGS.map((l) => l.id));
const PLATFORM_IDS = new Set<string>(PLATFORMS.map((p) => p.id));

export async function saveSettings(form: FormData) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");

  const mode = String(form.get("mode"));
  const discovery = String(form.get("discovery"));
  const langs = form.getAll("lang").map(String).filter((l) => LANG_IDS.has(l));
  const autoPlatform = form.get("platform_auto") === "on";
  const platforms = form.getAll("platform").map(String).filter((p) => PLATFORM_IDS.has(p));

  if (!MODES.includes(mode as Mode) || !(discovery in DISCOVERY_PENALTY)) redirect("/settings?error=invalid");

  const { error } = await supabase
    .from("profiles")
    .update({
      mode,
      discovery,
      content_langs: langs.length ? langs : ["en"],
      platforms: autoPlatform || platforms.length === 0 ? null : platforms,
    })
    .eq("id", userId);
  if (error) redirect("/settings?error=save");

  // The day's feed was built with the old settings.
  await supabase.from("feed_cache").delete().eq("user_id", userId);
  redirect("/feed");
}

const CHIP_IDS = new Set<string>(TOPIC_CHIPS.map((c) => c.id));

async function requireUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");
  return { supabase, userId };
}

/** Topics + free text, then rebuild the interest vector (feedback is replayed, so nothing learned is lost). */
export async function saveInterests(form: FormData) {
  const { supabase, userId } = await requireUser();
  const chips = form.getAll("chip").map(String).filter((c) => CHIP_IDS.has(c));
  const freeText = String(form.get("free_text") ?? "").trim().slice(0, 500);
  const { error } = await supabase
    .from("user_interests")
    .upsert({ user_id: userId, chips, free_text: freeText || null }, { onConflict: "user_id" });
  if (error || !(await rebuildInterest(supabase, userId))) redirect("/settings?error=save");
  redirect("/settings?saved=interests");
}

/** Languages and levels. Each row: 1–3 = confirmed at that level, "learning", or "remove". */
export async function saveSkills(form: FormData) {
  const { supabase, userId } = await requireUser();
  const rows = new Map<string, { level: number; kind: "confirmed" | "learning" }>();
  const read = (name: string, value: string) => {
    const skill = name.trim().slice(0, 40);
    if (!skill || value === "remove") return;
    if (value === "learning") rows.set(skill, { level: 1, kind: "learning" });
    else if (["1", "2", "3"].includes(value)) rows.set(skill, { level: Number(value), kind: "confirmed" });
  };
  for (const [key, value] of form.entries()) if (key.startsWith("level:")) read(key.slice(6), String(value));
  read(String(form.get("new_skill") ?? ""), String(form.get("new_level") ?? ""));

  const now = new Date().toISOString();
  const del = await supabase.from("user_skill_levels").delete().eq("user_id", userId);
  const ins = rows.size
    ? await supabase.from("user_skill_levels").insert([...rows].map(([skill, r]) => ({ user_id: userId, skill, level: r.level, kind: r.kind, updated_at: now })))
    : { error: null };
  const meta = await supabase.from("user_skills").upsert(
    { user_id: userId, want_to_learn: [...rows].filter(([, r]) => r.kind === "learning").map(([s]) => s), confirmed: true, updated_at: now },
    { onConflict: "user_id" },
  );
  if (del.error || ins.error || meta.error) redirect("/settings?error=save");
  await supabase.from("feed_cache").delete().eq("user_id", userId);
  redirect("/settings?saved=skills");
}
