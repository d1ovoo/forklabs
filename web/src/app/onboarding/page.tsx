import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { TOPIC_CHIPS, type Mode, type SkillLevel } from "@forklabs/core";
import { createClient } from "@/lib/supabase/server";
import { Logo } from "@/components/logo";
import { IsoScene, COMPACT_SCENE } from "@/components/iso-scene";
import { Onboarding } from "./onboarding";
import { SceneLoader } from "@/components/scene-loader";

export const metadata: Metadata = { title: "Set up your feed" };

export default function OnboardingPage() {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,620px)_1fr]">
      <div className="flex flex-col px-5 py-5 sm:px-8">
        <Logo />
        <div className="flex flex-1 items-center justify-center py-10">
          <Suspense fallback={<SceneLoader label="Reading your GitHub profile" className="w-full max-w-[520px]" />}>
            <OnboardingLoader />
          </Suspense>
        </div>
      </div>
      <div className="relative hidden flex-col items-center justify-center overflow-hidden border-l border-line bg-surface/40 px-10 lg:flex">
        <h2 className="headline max-w-[13ch] text-center text-[52px]">A feed that starts with you.</h2>
        <IsoScene
          scene={COMPACT_SCENE}
          title="Repositories drawn as blocks joined by branch lines, with one branch forking to a blue block labelled your PR."
          className="mt-10 h-auto w-full max-w-[480px]"
        />
      </div>
    </div>
  );
}

async function OnboardingLoader() {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) redirect("/login");

  const [skills, interests, levels, profile] = await Promise.all([
    supabase.from("user_skills").select("detected_stack, imported_at").eq("user_id", userId).maybeSingle(),
    supabase.from("user_interests").select("chips, free_text").eq("user_id", userId).maybeSingle(),
    supabase.from("user_skill_levels").select("skill, level, kind").eq("user_id", userId),
    supabase.from("profiles").select("mode").eq("id", userId).maybeSingle(),
  ]);

  const stack = (skills.data?.detected_stack ?? {}) as Record<string, number>;
  return (
    <Onboarding
      chips={TOPIC_CHIPS.map(({ id, label }) => ({ id, label }))}
      detected={Object.keys(stack)}
      imported={!!skills.data?.imported_at}
      initial={{
        chips: (interests.data?.chips as string[] | undefined) ?? [],
        freeText: (interests.data?.free_text as string | null) ?? "",
        levels: Object.fromEntries((levels.data ?? []).map((l) => [l.skill as string, { level: l.level as SkillLevel, kind: l.kind as "confirmed" | "learning" }])),
        mode: (profile.data?.mode as Mode | null) ?? null,
      }}
    />
  );
}
