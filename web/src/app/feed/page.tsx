import type { Metadata } from "next";
import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MODE_COPY, type Mode } from "@forklabs/core";
import { Logo } from "@/components/logo";
import { getCurrentUser } from "@/lib/auth";
import { getSaved, getUseFeed } from "@/lib/feed";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "@/app/auth/actions";
import { FeedGrid } from "./feed-grid";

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
    <div className="flex items-center gap-3">
      <span className="flex items-center gap-2 text-sm text-muted">
        {user.avatarUrl ? <Image src={user.avatarUrl} alt="" width={24} height={24} className="rounded-full" /> : null}
        <span className="hidden sm:inline">{user.githubLogin ? `@${user.githubLogin}` : "Signed in"}</span>
      </span>
      <Link href="/onboarding" className="btn-ghost hidden sm:inline-flex">Edit setup</Link>
      <form action={signOut}>
        <button type="submit" className="btn-ghost">Sign out</button>
      </form>
    </div>
  );
}

async function Feed({ searchParams }: { searchParams: PageProps<"/feed">["searchParams"] }) {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { data: profile } = await supabase.from("profiles").select("mode").eq("id", user.id).maybeSingle();
  if (!profile?.mode) redirect("/onboarding");

  const { tab } = await searchParams;
  const saved = tab === "saved";
  const items = saved ? await getSaved(supabase, user.id) : await getUseFeed(supabase, user.id, user.githubLogin);
  const mode = profile.mode as Mode;

  return (
    <>
      <div className="mt-8 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <p className="kicker text-muted">{MODE_COPY[mode].label} mode</p>
          <h1 className="headline mt-2 text-[34px] sm:text-[44px]">{saved ? "Saved" : "Today's picks"}</h1>
        </div>
        <nav aria-label="Feed" className="flex gap-1 rounded-full border border-line p-1 text-sm">
          <Link href="/feed" aria-current={!saved ? "page" : undefined} className={`rounded-full px-4 py-1.5 ${!saved ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}>Today</Link>
          <Link href="/feed?tab=saved" aria-current={saved ? "page" : undefined} className={`rounded-full px-4 py-1.5 ${saved ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}>Saved</Link>
        </nav>
      </div>
      {mode !== "use" && !saved && (
        <p className="mt-5 rounded-lg border border-line bg-surface px-4 py-3 text-sm text-muted">
          Contribute picks, with specific issues at your level, arrive once issue scoring is live. Until then
          you&apos;re seeing repos to use.
        </p>
      )}
      <FeedGrid initialItems={items} variant={saved ? "saved" : "today"} now={new Date().getTime()} />
    </>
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
