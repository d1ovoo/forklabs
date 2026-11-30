import type { Metadata } from "next";
import { Suspense } from "react";
import Image from "next/image";
import { Logo } from "@/components/logo";
import { getCurrentUser } from "@/lib/auth";
import { signOut } from "@/app/auth/actions";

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

/** Feed empty state until onboarding (SPEC §9 step 3) and the Use feed (step 4) exist. */
async function SetupNotice() {
  const user = await getCurrentUser();
  return (
    <section className="mt-16 max-w-xl">
      <h1 className="headline text-[40px] sm:text-[52px]">
        You&apos;re in{user.githubLogin ? `, @${user.githubLogin}` : ""}.
      </h1>
      <p className="mt-5 text-[15px] leading-relaxed text-muted">
        Your feed needs about a minute of setup first: a few topics you like, ten quick swipes, and
        the languages you write yourself. Setup isn&apos;t open yet. It&apos;s the next part of
        forklabs being built.
      </p>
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
