import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CONTENT_LANGS, MODES, MODE_COPY, PLATFORMS } from "@forklabs/core";
import { Logo } from "@/components/logo";
import { createClient } from "@/lib/supabase/server";
import { saveSettings } from "./actions";

export const metadata: Metadata = { title: "Settings" };

const DISCOVERY = [
  { id: "popular", label: "Popular", blurb: "Well-known projects rank as they come. Expect familiar names." },
  { id: "balanced", label: "Balanced", blurb: "Very popular repos are pushed down a little, so smaller projects get room." },
  { id: "niche", label: "Hidden gems", blurb: "Strongly favours small and lesser-known projects." },
] as const;

export default function SettingsPage({ searchParams }: PageProps<"/settings">) {
  return (
    <>
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo />
        <Link href="/feed" className="btn-ghost">Back to feed</Link>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-5 pb-20 sm:px-8">
        <h1 className="headline mt-8 text-[40px]">Settings</h1>
        <Suspense fallback={<div className="mt-10 h-96 animate-pulse rounded-xl bg-surface" />}>
          <SettingsForm searchParams={searchParams} />
        </Suspense>
      </main>
    </>
  );
}

async function SettingsForm({ searchParams }: { searchParams: PageProps<"/settings">["searchParams"] }) {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) redirect("/login");
  const { data: p } = await supabase.from("profiles").select("mode, content_langs, platforms, discovery").eq("id", userId).maybeSingle();
  const { error } = await searchParams;

  const langs = (p?.content_langs as string[] | null) ?? ["en"];
  const platforms = (p?.platforms as string[] | null) ?? null;
  const box = "h-4 w-4 accent-[#337aff]";

  return (
    <form action={saveSettings} className="mt-8 space-y-6">
      {error && (
        <p role="alert" className="rounded-lg border border-[#ff8a80]/40 px-4 py-3 text-sm text-[#ff8a80]">
          Your settings weren&apos;t saved. Try again.
        </p>
      )}

      <Section title="Feed mode">
        {MODES.map((m) => (
          <Option key={m} type="radio" name="mode" value={m} defaultChecked={(p?.mode ?? "use") === m} label={MODE_COPY[m].label} blurb={MODE_COPY[m].blurb} />
        ))}
      </Section>

      <Section title="Discovery" note="How much room smaller projects get against famous ones.">
        {DISCOVERY.map((d) => (
          <Option key={d.id} type="radio" name="discovery" value={d.id} defaultChecked={(p?.discovery ?? "balanced") === d.id} label={d.label} blurb={d.blurb} />
        ))}
      </Section>

      <Section title="Project languages" note="Repos whose README is written in these languages. English only by default.">
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          {CONTENT_LANGS.map((l) => (
            <label key={l.id} className="flex items-center gap-2 text-[15px]">
              <input type="checkbox" name="lang" value={l.id} defaultChecked={langs.includes(l.id)} className={box} />
              {l.label}
            </label>
          ))}
        </div>
      </Section>

      <Section title="Your platform" note="Apps tied to one desktop OS are only shown if it's yours. Libraries and cross-platform tools always show.">
        <label className="flex items-center gap-2 text-[15px]">
          <input type="checkbox" name="platform_auto" defaultChecked={platforms === null} className={box} />
          Detect from my browser
        </label>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
          {PLATFORMS.map((pl) => (
            <label key={pl.id} className="flex items-center gap-2 text-[15px] text-muted">
              <input type="checkbox" name="platform" value={pl.id} defaultChecked={platforms?.includes(pl.id) ?? false} className={box} />
              {pl.label}
            </label>
          ))}
        </div>
        <p className="mt-2 text-[13px] text-muted">Ticked platforms are used when browser detection is off.</p>
      </Section>

      <Section title="Interests and skills">
        <p className="text-[15px] text-muted">Topics, swipes, the languages you write and your level in each.</p>
        <Link href="/onboarding" className="btn-ghost mt-3">Edit interests and skills</Link>
      </Section>

      <div className="flex justify-end border-t border-line pt-6">
        <button type="submit" className="btn-primary">Save settings</button>
      </div>
    </form>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <fieldset className="rounded-xl border border-line bg-surface p-5 sm:p-6">
      <legend className="sr-only">{title}</legend>
      <h2 className="kicker text-fg">{title}</h2>
      {note && <p className="mt-1.5 text-sm text-muted">{note}</p>}
      <div className="mt-4 space-y-2">{children}</div>
    </fieldset>
  );
}

function Option(props: { type: "radio"; name: string; value: string; defaultChecked: boolean; label: string; blurb: string }) {
  return (
    <label className="flex cursor-pointer gap-3 rounded-lg border border-line px-4 py-3 transition-colors hover:border-line-strong has-[:checked]:border-accent has-[:checked]:bg-accent/10">
      <input type={props.type} name={props.name} value={props.value} defaultChecked={props.defaultChecked} className="mt-1 h-4 w-4 accent-[#337aff]" />
      <span>
        <span className="block text-[15px] font-medium">{props.label}</span>
        <span className="block text-sm text-muted">{props.blurb}</span>
      </span>
    </label>
  );
}
