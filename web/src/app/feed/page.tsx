import type { Metadata } from "next";
import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { levelSuggestions, platformFromUserAgent, type Discovery, type Mode, type Platform, type SkillLevel } from "@forklabs/core";
import { Logo } from "@/components/logo";
import { getCurrentUser } from "@/lib/auth";
import { getFeed, getSaved } from "@/lib/feed";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "@/app/auth/actions";
import { FeedGrid } from "./feed-grid";
import { LevelSuggestions } from "./level-suggestion";

export const metadata: Metadata = { title: "Your feed" };

export default function FeedPage({ searchParams }: PageProps<"/feed">) {
  return (
    <>
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo />
        <Suspense fallback={<div className="h-9 w-40 animate-pulse rounded-full bg-raised" />}>
          <Account />
        </Suspense>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-5 pb-20 sm:px-8">
        <Suspense fallback={<FeedSkeleton />}>
          <Feed searchParams={searchParams} />
        </Suspense>
      </main>
    </>
  );
}

async function Account() {
  const user = await getCurrentUser();
  return (
    <div className="flex items-center gap-2 sm:gap-3">
      <span className="flex items-center gap-2 text-sm text-muted">
        {user.avatarUrl ? <Image src={user.avatarUrl} alt="" width={24} height={24} className="rounded-full" /> : null}
        <span className="hidden sm:inline">{user.githubLogin ? `@${user.githubLogin}` : "Signed in"}</span>
      </span>
      <Link href="/settings" className="btn-ghost">Settings</Link>
      <form action={signOut}>
        <button type="submit" className="btn-ghost">Sign out</button>
      </form>
    </div>
  );
}

async function Feed({ searchParams }: { searchParams: PageProps<"/feed">["searchParams"] }) {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("mode, content_langs, platforms, discovery")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile?.mode) redirect("/onboarding");

  const { tab } = await searchParams;
  const saved = tab === "saved";
  // The profile only decides which view opens first; the tabs switch between them.
  const view: Mode = tab === "use" || tab === "contribute" ? tab : (profile.mode as Mode);
  const browserOs = platformFromUserAgent((await headers()).get("user-agent"));
  const prefs = {
    contentLangs: (profile.content_langs as string[] | null) ?? ["en"],
    platforms: (profile.platforms as Platform[] | null) ?? (browserOs ? [browserOs] : null),
    discovery: ((profile.discovery as Discovery | null) ?? "balanced") as Discovery,
  };
  const items = saved ? await getSaved(supabase, user.id) : await getFeed(supabase, user.id, user.githubLogin, view, prefs);
  const tabs = [
    { id: "use", label: "Use", href: "/feed?tab=use", active: !saved && view === "use" },
    { id: "contribute", label: "Contribute", href: "/feed?tab=contribute", active: !saved && view === "contribute" },
    { id: "saved", label: "Saved", href: "/feed?tab=saved", active: saved },
  ];

  return (
    <>
      <div className="mt-8 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <p className="kicker text-muted">{saved ? "Your list" : view === "use" ? "Repos to use" : "Issues you can take on"}</p>
          <h1 className="headline mt-2 text-[34px] sm:text-[44px]">{saved ? "Saved" : "Today's picks"}</h1>
        </div>
        <nav aria-label="Feed views" className="flex gap-1 rounded-full border border-line p-1 text-sm">
          {tabs.map((t) => (
            <Link key={t.id} href={t.href} aria-current={t.active ? "page" : undefined} className={`rounded-full px-4 py-1.5 ${t.active ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}>
              {t.label}
            </Link>
          ))}
        </nav>
      </div>
      {!saved && <LevelSuggestions suggestions={await suggestionsFor(supabase, user.id)} />}
      {/* key: switching tabs must remount, or the grid keeps the previous tab's list */}
      <FeedGrid key={saved ? "saved" : view} initialItems={items} variant={saved ? "saved" : "today"} mode={view} now={new Date().getTime()} />
    </>
  );
}

/** "Too hard" answers per language → a level suggestion after three (SPEC §3, §6.6). */
async function suggestionsFor(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const [{ data: tooHard }, { data: levels }, { data: skills }] = await Promise.all([
    supabase.from("feedback").select("repo_id").eq("user_id", userId).eq("reason", "too_hard"),
    supabase.from("user_skill_levels").select("skill, level, kind").eq("user_id", userId).eq("kind", "confirmed"),
    supabase.from("user_skills").select("dismissed_suggestions").eq("user_id", userId).maybeSingle(),
  ]);
  if (!tooHard?.length || !levels?.length) return [];
  const { data: repos } = await supabase.from("repos").select("primary_lang").in("id", tooHard.map((f) => f.repo_id));
  const byLower = new Map(levels.map((l) => [String(l.skill).toLowerCase(), String(l.skill)]));
  const counts = new Map<string, number>();
  for (const r of repos ?? []) {
    const skill = r.primary_lang ? byLower.get(String(r.primary_lang).toLowerCase()) : undefined;
    if (skill) counts.set(skill, (counts.get(skill) ?? 0) + 1);
  }
  return levelSuggestions(
    counts,
    new Map(levels.map((l) => [String(l.skill).toLowerCase(), l.level as SkillLevel])),
    new Set((skills?.dismissed_suggestions as string[] | undefined) ?? []),
  );
}

function FeedSkeleton() {
  return (
    <div className="mt-24 grid gap-5 md:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading your feed">
      {Array.from({ length: 6 }, (_, k) => (
        <div key={k} className="clip-corner h-52 animate-pulse bg-surface" />
      ))}
    </div>
  );
}
