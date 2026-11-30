"use server";

import { redirect } from "next/navigation";
import { CONTENT_LANGS, DISCOVERY_PENALTY, MODES, PLATFORMS, type Mode } from "@forklabs/core";
import { createClient } from "@/lib/supabase/server";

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
