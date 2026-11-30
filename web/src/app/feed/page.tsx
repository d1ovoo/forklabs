import type { Metadata } from "next";
import { Suspense } from "react";
import Image from "next/image";
import { Logo } from "@/components/logo";
import { getCurrentUser } from "@/lib/auth";
import { signOut } from "@/app/auth/actions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MODE_COPY, SKILL_LEVEL_COPY, TOPIC_CHIPS, type Mode, type SkillLevel } from "@forklabs/core";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Your feed" };

export default function FeedPage() {
  return (
    <>
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo />
        <Suspense fallback={<div className="h-9 w-40 animate-pulse rounded-full bg-raised" />}>
          <Account />
        </Suspense>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-5 pb-20 sm:px-8">
        <Suspense fallback={<FeedSkeleton />}>
          <SetupNotice />
        </Suspense>
      </main>
    </>
  );
}

async function Account() {
  const user = await getCurrentUser();
  return (
    <div className="flex items-center gap-3">
      <span className="flex items-center gap-2 text-sm text-muted">
        {user.avatarUrl ? (
          <Image src={user.avatarUrl} alt="" width={24} height={24} className="rounded-full" />
        ) : null}
        {user.githubLogin ? `@${user.githubLogin}` : "Signed in"}
      </span>
      <form action={signOut}>
        <button type="submit" className="btn-ghost">
          Sign out
        </button>
      </form>
    </div>
  );
}

/** Until the Use feed (SPEC §9 step 4) exists: send new users to setup, show a summary after. */
async function SetupNotice() {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const [{ data: profile }, { data: interests }, { data: levels }] = await Promise.all([
    supabase.from("profiles").select("mode").eq("id", user.id).maybeSingle(),
    supabase.from("user_interests").select("chips").eq("user_id", user.id).maybeSingle(),
    supabase.from("user_skill_levels").select("skill, level, kind").eq("user_id", user.id),
  ]);
  if (!profile?.mode) redirect("/onboarding");

  const chipLabels = ((interests?.chips as string[] | undefined) ?? [])
    .map((id) => TOPIC_CHIPS.find((c) => c.id === id)?.label)
    .filter(Boolean);
  return (
    <section className="mt-16 max-w-xl">
      <h1 className="headline text-[40px] sm:text-[52px]">
        You&apos;re set up{user.githubLogin ? `, @${user.githubLogin}` : ""}.
      </h1>
      <p className="mt-5 text-[15px] leading-relaxed text-muted">
        Your first recommendations are the next part of forklabs being built. Here&apos;s what it will start from:
      </p>
      <dl className="mt-8 space-y-4 text-[15px]">
        <div className="flex gap-4"><dt className="kicker mt-1 w-24 shrink-0 text-muted">Mode</dt><dd>{MODE_COPY[profile.mode as Mode].label}</dd></div>
        <div className="flex gap-4"><dt className="kicker mt-1 w-24 shrink-0 text-muted">Topics</dt><dd>{chipLabels.length ? chipLabels.join(", ") : "None picked"}</dd></div>
        <div className="flex gap-4"><dt className="kicker mt-1 w-24 shrink-0 text-muted">Skills</dt><dd className="font-mono text-[13px] leading-6">{(levels ?? []).length ? (levels ?? []).map((l) => `${l.skill} · ${l.kind === "learning" ? "learning" : SKILL_LEVEL_COPY[l.level as SkillLevel].label}`).join("  /  ") : "None added"}</dd></div>
      </dl>
      <Link href="/onboarding" className="btn-ghost mt-8">Edit setup</Link>
    </section>
  );
}

function FeedSkeleton() {
  return (
    <div className="mt-16 grid gap-5 md:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading your feed">
      {Array.from({ length: 3 }, (_, k) => (
        <div key={k} className="clip-corner h-48 animate-pulse bg-surface" />
      ))}
    </div>
  );
}
