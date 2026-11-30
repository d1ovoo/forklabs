import { Suspense } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SignInButton } from "./sign-in-button";

async function isSignedIn() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return !!data?.claims?.sub;
}

/**
 * Landing-page buttons that know about the session: signed-in visitors get "Your feed" instead of
 * a sign-in that would bounce them through GitHub again. Reading the session is request-time, so
 * each sits in its own Suspense boundary; the placeholder keeps the layout from jumping.
 */
export function HeroCta({ className = "" }: { className?: string }) {
  return (
    <Suspense fallback={<span aria-hidden className={`inline-block h-[46px] w-[200px] rounded-full bg-raised ${className}`} />}>
      <HeroCtaInner className={className} />
    </Suspense>
  );
}

async function HeroCtaInner({ className }: { className: string }) {
  if (await isSignedIn()) {
    return (
      <Link href="/feed" className={`btn-primary ${className}`}>
        Open your feed
      </Link>
    );
  }
  return <SignInButton className={className} />;
}

const navClass = "rounded-full border border-line-strong px-4 py-2 text-sm text-fg transition-colors hover:border-fg";

export function NavCta() {
  return (
    <Suspense fallback={<span aria-hidden className="inline-block h-[38px] w-[84px] rounded-full border border-line" />}>
      <NavCtaInner />
    </Suspense>
  );
}

async function NavCtaInner() {
  const signedIn = await isSignedIn();
  return (
    <Link href={signedIn ? "/feed" : "/login"} className={navClass}>
      {signedIn ? "Your feed" : "Sign in"}
    </Link>
  );
}
