"use client";

import Link from "next/link";
import { Logo } from "@/components/logo";

/** Any unexpected failure while rendering a page. */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex min-h-dvh flex-col px-5 py-5 sm:px-8">
      <Logo />
      <main className="flex flex-1 items-center justify-center py-12">
        <div className="w-full max-w-[440px] rounded-xl border border-line bg-surface p-7 sm:p-8">
          <h1 className="text-2xl font-semibold tracking-tight">This page didn&apos;t load</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">
            Something failed on our side while building it. Your saved repos and settings are safe. Try again, or go
            back to your feed.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-4">
            <button type="button" onClick={reset} className="btn-primary">
              Try again
            </button>
            <Link href="/feed" className="text-sm text-muted hover:text-fg">
              Back to your feed
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
