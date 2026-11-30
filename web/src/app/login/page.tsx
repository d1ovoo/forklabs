import type { Metadata } from "next";
import { Logo } from "@/components/logo";
import { SignInButton } from "@/components/sign-in-button";
import { IsoScene, COMPACT_SCENE } from "@/components/iso-scene";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      {/* Left: form card */}
      <div className="flex flex-col px-5 py-5 sm:px-8">
        <Logo />
        <div className="flex flex-1 items-center justify-center py-12">
          <div className="w-full max-w-[400px] rounded-xl border border-line bg-surface">
            <div className="p-7 sm:p-8">
              <h1 className="text-2xl font-semibold tracking-tight">Sign in to forklabs</h1>
              <p className="mt-2 text-[15px] leading-relaxed text-muted">
                We use your GitHub account to see which languages you write and what you&apos;ve
                starred. That gives your first feed a head start.
              </p>
              <SignInButton className="mt-7 w-full justify-center" />
            </div>
            <ul className="space-y-2.5 border-t border-line p-7 text-sm text-muted sm:px-8">
              <li className="flex gap-2.5">
                <Check /> Public repos and stars only
              </li>
              <li className="flex gap-2.5">
                <Check /> Read once at sign-in, then the token is discarded
              </li>
              <li className="flex gap-2.5">
                <Check /> Never posts, stars or forks anything for you
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Right: headline + illustration */}
      <div className="relative hidden flex-col items-center justify-center overflow-hidden border-l border-line bg-surface/40 px-10 lg:flex">
        <h2 className="headline max-w-[14ch] text-center text-[52px]">Repos that fit the way you work.</h2>
        <IsoScene
          scene={COMPACT_SCENE}
          title="Repositories drawn as blocks joined by branch lines, with one branch forking to a blue block labelled your PR."
          className="mt-10 h-auto w-full max-w-[520px]"
        />
      </div>
    </div>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 16 16" className="mt-[3px] h-3.5 w-3.5 shrink-0 text-accent-fg" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M3 8.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
