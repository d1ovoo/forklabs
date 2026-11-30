import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { SignInButton } from "@/components/sign-in-button";

export const metadata: Metadata = { title: "Sign-in didn't finish" };

const REASONS: Record<string, string> = {
  denied: "GitHub didn't grant access, so there's no account to sign in with. You can try again and choose Authorize.",
  start: "forklabs couldn't reach the sign-in service. Check your connection and try again.",
  exchange: "The sign-in link expired or was already used. Start again from the button below.",
};

async function Reason({ searchParams }: { searchParams: PageProps<"/auth/error">["searchParams"] }) {
  const { reason } = await searchParams;
  const key = typeof reason === "string" && reason in REASONS ? reason : "exchange";
  return <p className="mt-2 text-[15px] leading-relaxed text-muted">{REASONS[key]}</p>;
}

export default function AuthErrorPage({ searchParams }: PageProps<"/auth/error">) {
  return (
    <div className="flex min-h-dvh flex-col px-5 py-5 sm:px-8">
      <Logo />
      <main className="flex flex-1 items-center justify-center py-12">
        <div className="w-full max-w-[420px] rounded-xl border border-line bg-surface p-7 sm:p-8">
          <h1 className="text-2xl font-semibold tracking-tight">Sign-in didn&apos;t finish</h1>
          <Suspense fallback={<p className="mt-2 h-12 animate-pulse rounded bg-raised" />}>
            <Reason searchParams={searchParams} />
          </Suspense>
          <div className="mt-7 flex flex-wrap items-center gap-4">
            <SignInButton />
            <Link href="/" className="text-sm text-muted hover:text-fg">
              Back to home
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
