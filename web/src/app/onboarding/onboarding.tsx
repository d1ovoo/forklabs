"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { MAX_LEVEL_ROWS, MODE_COPY, MODES, SKILL_LEVEL_COPY, type Mode, type SkillLevel } from "@forklabs/core";
import { completeOnboarding, getSwipeDeck, type SwipeRepo } from "./actions";

type Props = {
  chips: { id: string; label: string }[];
  detected: string[];
  imported: boolean;
  initial: {
    chips: string[];
    freeText: string;
    levels: Record<string, { level: SkillLevel; kind: "confirmed" | "learning" }>;
    mode: Mode | null;
  };
};

const STEP_TITLES = ["What are you into?", "Ten quick picks", "What do you write yourself?", "Where do you want to start?"] as const;
const LANGUAGES = ["TypeScript", "JavaScript", "Python", "Go", "Rust", "Java", "Kotlin", "C", "C++", "C#", "Swift", "Ruby", "PHP", "Dart", "Elixir", "Haskell", "Scala", "Zig", "Lua", "Shell", "HTML", "CSS", "SQL", "R", "Julia", "OCaml", "Clojure", "Nim", "Solidity", "Vue", "Svelte"];

export function Onboarding({ chips, detected, imported, initial }: Props) {
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string[]>(initial.chips);
  const [freeText, setFreeText] = useState(initial.freeText);
  const [deck, setDeck] = useState<SwipeRepo[] | null>(null);
  const [swipes, setSwipes] = useState<Record<string, boolean>>({});
  const savedConfirmed = Object.entries(initial.levels).filter(([, v]) => v.kind === "confirmed").map(([k]) => k);
  const [skills, setSkills] = useState<string[]>(savedConfirmed.length ? savedConfirmed : detected);
  const [learning, setLearning] = useState<string[]>(Object.entries(initial.levels).filter(([, v]) => v.kind === "learning").map(([k]) => k));
  const [levels, setLevels] = useState<Record<string, SkillLevel>>(
    Object.fromEntries(Object.entries(initial.levels).filter(([, v]) => v.kind === "confirmed").map(([k, v]) => [k, v.level])),
  );
  const [skillPhase, setSkillPhase] = useState<"pick" | "level">("pick");
  const [mode, setMode] = useState<Mode | null>(initial.mode ?? "contribute");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const goSwipe = () =>
    start(async () => {
      setDeck(await getSwipeDeck(picked));
      setStep(1);
    });

  const finish = () => {
    if (!mode) {
      setError("Choose where to start.");
      return;
    }
    setError(null);
    start(async () => {
      const res = await completeOnboarding({
        chips: picked,
        freeText,
        swipes,
        mode,
        skills: [
          ...skills.slice(0, MAX_LEVEL_ROWS).filter((s) => levels[s]).map((s) => ({ name: s, level: levels[s]!, kind: "confirmed" as const })),
          ...learning.map((s) => ({ name: s, level: 1 as SkillLevel, kind: "learning" as const })),
        ],
      });
      if (res && !res.ok) setError(res.error);
    });
  };

  return (
    <section className="w-full max-w-[520px] rounded-xl border border-line bg-surface" aria-labelledby="ob-title">
      <header className="flex items-center justify-between border-b border-line px-6 py-4 sm:px-7">
        <p className="kicker text-muted">
          <span className="text-fg">{String(step + 1).padStart(2, "0")}</span> / 04
        </p>
        {step > 0 && (
          <button type="button" className="kicker text-muted hover:text-fg" onClick={() => (step === 2 && skillPhase === "level" ? setSkillPhase("pick") : setStep(step - 1))}>
            Back
          </button>
        )}
      </header>

      <div className="px-6 py-6 sm:px-7">
        <h1 id="ob-title" className="text-2xl font-semibold tracking-tight">
          {STEP_TITLES[step]}
        </h1>

        {step === 0 && (
          <Interests chips={chips} picked={picked} setPicked={setPicked} freeText={freeText} setFreeText={setFreeText} />
        )}
        {step === 1 && <Swipe deck={deck ?? []} swipes={swipes} setSwipes={setSwipes} onDone={() => setStep(2)} />}
        {step === 2 &&
          (skillPhase === "pick" ? (
            <Skills detected={detected} imported={imported} skills={skills} setSkills={setSkills} learning={learning} setLearning={setLearning} />
          ) : (
            <Levels skills={skills.slice(0, MAX_LEVEL_ROWS)} levels={levels} setLevels={setLevels} />
          ))}
        {step === 3 && <ModePick mode={mode} setMode={setMode} />}

        {error && (
          <p role="alert" className="mt-4 text-sm text-[#ff8a80]">
            {error}
          </p>
        )}
      </div>

      <footer className="flex items-center justify-between gap-3 border-t border-line px-6 py-4 sm:px-7">
        <Footer
          step={step}
          pending={pending}
          skillPhase={skillPhase}
          levelsDone={skills.slice(0, MAX_LEVEL_ROWS).every((s) => levels[s])}
          hasSkills={skills.length > 0}
          onInterests={goSwipe}
          onSwipeSkip={() => setStep(2)}
          onSkillsConfirm={() => (skills.length ? setSkillPhase("level") : setStep(3))}
          onLevelsDone={() => setStep(3)}
          onSkillsSkip={() => {
            setSkills([]);
            setStep(3);
          }}
          onFinish={finish}
        />
      </footer>
    </section>
  );
}

// ── step 1 ────────────────────────────────────────────────────────────────────

function Interests(p: { chips: Props["chips"]; picked: string[]; setPicked: (v: string[]) => void; freeText: string; setFreeText: (v: string) => void }) {
  const toggle = (id: string) => p.setPicked(p.picked.includes(id) ? p.picked.filter((x) => x !== id) : [...p.picked, id]);
  return (
    <>
      <p className="mt-2 text-[15px] text-muted">Pick a few topics. They decide which repos you see next.</p>
      <div className="mt-5 flex flex-wrap gap-2">
        {p.chips.map((c) => {
          const on = p.picked.includes(c.id);
          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(c.id)}
              className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors ${on ? "border-accent bg-accent/15 text-fg" : "border-line-strong text-muted hover:border-fg hover:text-fg"}`}
            >
              {c.label}
            </button>
          );
        })}
      </div>
      <label className="mt-6 block">
        <span className="kicker text-muted">Describe what you&apos;re into (optional)</span>
        <textarea
          value={p.freeText}
          onChange={(e) => p.setFreeText(e.target.value)}
          maxLength={500}
          rows={3}
          placeholder="Terminal tools in Rust, local-first apps, anything with synths"
          className="mt-2 w-full resize-none rounded-md border border-line-strong bg-ink px-3 py-2 text-[15px] text-fg placeholder:text-muted/70 focus:border-accent"
        />
      </label>
    </>
  );
}

// ── step 2 ────────────────────────────────────────────────────────────────────

function Swipe(p: { deck: SwipeRepo[]; swipes: Record<string, boolean>; setSwipes: (v: Record<string, boolean>) => void; onDone: () => void }) {
  const [i, setI] = useState(0);
  const repo = p.deck[i];
  const { onDone, setSwipes, swipes } = p;

  useEffect(() => {
    if (!repo) return;
    const answer = (like: boolean) => {
      setSwipes({ ...swipes, [repo.id]: like });
      if (i + 1 >= p.deck.length) onDone();
      else setI(i + 1);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") answer(false);
      if (e.key === "ArrowRight") answer(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [repo, i, p.deck.length, swipes, setSwipes, onDone]);

  if (!repo) {
    return (
      <p className="mt-3 text-[15px] text-muted">
        The repo pool is still filling up, so there&apos;s nothing to swipe on yet. Skip this step; your topics and stars
        still shape the feed.
      </p>
    );
  }

  const answer = (like: boolean) => {
    setSwipes({ ...swipes, [repo.id]: like });
    if (i + 1 >= p.deck.length) onDone();
    else setI(i + 1);
  };

  return (
    <>
      <p className="mt-2 text-[15px] text-muted">Would you use or follow this? Your answers teach forklabs your taste.</p>
      <div className="relative mt-5">
        <div aria-hidden className="absolute inset-x-3 -bottom-2 h-full rounded-lg border border-line bg-raised/60" />
        <article className="clip-corner relative bg-line p-px" aria-live="polite">
          <div className="clip-corner bg-raised p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="kicker truncate text-[13px] text-fg">{repo.fullName}</h2>
              <span className="kicker shrink-0 text-[11px] text-muted">
                {i + 1} / {p.deck.length}
              </span>
            </div>
            <p className="mt-2 min-h-[3em] text-[15px] leading-snug text-fg/90">{repo.description ?? "No description."}</p>
            <ul className="mt-4 flex flex-wrap gap-2" aria-label="Details">
              {repo.language && <li className="rounded-md bg-ink px-2 py-1 font-mono text-[11.5px] text-muted">{repo.language}</li>}
              <li className="rounded-md bg-ink px-2 py-1 font-mono text-[11.5px] text-muted">★ {repo.stars.toLocaleString("en")}</li>
              {repo.isEarly && <li className="kicker rounded-full border border-line-strong px-2 py-0.5 text-[10px] text-muted">Early project</li>}
              {repo.topics.map((t) => (
                <li key={t} className="rounded-md bg-ink px-2 py-1 font-mono text-[11.5px] text-muted">
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </article>
      </div>
      <div className="mt-6 grid grid-cols-2 gap-3">
        <button type="button" onClick={() => answer(false)} className="flex items-center justify-center gap-2 rounded-full border border-line-strong py-2.5 text-sm hover:border-fg">
          <Key>←</Key> Not for me
        </button>
        <button type="button" onClick={() => answer(true)} className="flex items-center justify-center gap-2 rounded-full border border-accent bg-accent/15 py-2.5 text-sm hover:bg-accent/25">
          Into it <Key>→</Key>
        </button>
      </div>
    </>
  );
}

function Key({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-line-strong bg-ink px-1.5 py-0.5 font-mono text-[11px] text-muted">{children}</kbd>;
}

// ── step 3 ────────────────────────────────────────────────────────────────────

function Skills(p: { detected: string[]; imported: boolean; skills: string[]; setSkills: (v: string[]) => void; learning: string[]; setLearning: (v: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const [learnDraft, setLearnDraft] = useState("");
  const all = useMemo(() => [...new Set([...p.detected, ...p.skills])], [p.detected, p.skills]);
  const add = (list: string[], set: (v: string[]) => void, value: string, clear: () => void) => {
    const v = value.trim();
    if (v && !list.includes(v)) set([...list, v]);
    clear();
  };

  return (
    <>
      <p className="mt-2 text-[15px] text-muted">
        {p.detected.length
          ? "From your public repos. Remove anything you didn't write yourself; AI-written code counts as not yours here."
          : p.imported
            ? "We didn't find languages in your public repos. Add the ones you can write yourself."
            : "Add the languages you can write yourself."}
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        {all.map((s) => {
          const on = p.skills.includes(s);
          return (
            <button
              key={s}
              type="button"
              aria-pressed={on}
              onClick={() => p.setSkills(on ? p.skills.filter((x) => x !== s) : [...p.skills, s])}
              className={`rounded-full border px-3.5 py-1.5 font-mono text-[13px] transition-colors ${on ? "border-accent bg-accent/15 text-fg" : "border-line-strong text-muted line-through decoration-muted/60 hover:text-fg"}`}
            >
              {s}
            </button>
          );
        })}
      </div>
      <form className="mt-4 flex gap-2" onSubmit={(e) => (e.preventDefault(), add(p.skills, p.setSkills, draft, () => setDraft("")))}>
        <input
          list="langs"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Add a language"
          aria-label="Add a language you write"
          className="min-w-0 flex-1 rounded-md border border-line-strong bg-ink px-3 py-2 text-sm focus:border-accent"
        />
        <button type="submit" className="btn-ghost">Add</button>
      </form>
      <div className="mt-6 border-t border-line pt-5">
        <p className="kicker text-muted">Want to learn (optional)</p>
        <p className="mt-1 text-sm text-muted">These get you a few Stretch picks, labelled as such.</p>
        {p.learning.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {p.learning.map((s) => (
              <button key={s} type="button" onClick={() => p.setLearning(p.learning.filter((x) => x !== s))} className="rounded-full border border-line-strong px-3 py-1 font-mono text-[13px] text-fg" aria-label={`Remove ${s}`}>
                {s} ×
              </button>
            ))}
          </div>
        )}
        <form className="mt-3 flex gap-2" onSubmit={(e) => (e.preventDefault(), add(p.learning, p.setLearning, learnDraft, () => setLearnDraft("")))}>
          <input
            list="langs"
            value={learnDraft}
            onChange={(e) => setLearnDraft(e.target.value)}
            placeholder="Add a language to learn"
            aria-label="Add a language you want to learn"
            className="min-w-0 flex-1 rounded-md border border-line-strong bg-ink px-3 py-2 text-sm focus:border-accent"
          />
          <button type="submit" className="btn-ghost">Add</button>
        </form>
      </div>
      <datalist id="langs">
        {LANGUAGES.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
    </>
  );
}

function Levels(p: { skills: string[]; levels: Record<string, SkillLevel>; setLevels: (v: Record<string, SkillLevel>) => void }) {
  return (
    <>
      <p className="mt-2 text-[15px] text-muted">Pick what you can do in each. It decides which issues you&apos;ll see.</p>
      <ul className="mt-5 space-y-4">
        {p.skills.map((s) => {
          const current = p.levels[s];
          return (
            <li key={s}>
              <p className="font-mono text-[13px] text-fg">{s}</p>
              <div role="radiogroup" aria-label={`${s} level`} className="mt-2 grid grid-cols-3 overflow-hidden rounded-md border border-line-strong">
                {([1, 2, 3] as SkillLevel[]).map((lv) => (
                  <button
                    key={lv}
                    type="button"
                    role="radio"
                    aria-checked={current === lv}
                    onClick={() => p.setLevels({ ...p.levels, [s]: lv })}
                    className={`border-line-strong py-2 text-sm transition-colors [&:not(:first-child)]:border-l ${current === lv ? "bg-accent-strong text-white" : "text-muted hover:bg-raised hover:text-fg"}`}
                  >
                    {SKILL_LEVEL_COPY[lv].label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 min-h-[1.25rem] text-[13px] text-muted">{current ? SKILL_LEVEL_COPY[current].can : ""}</p>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// ── step 4 ────────────────────────────────────────────────────────────────────

function ModePick(p: { mode: Mode | null; setMode: (m: Mode) => void }) {
  return (
    <div role="radiogroup" aria-label="Starting view" className="mt-5 space-y-3">
      {MODES.map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={p.mode === m}
          onClick={() => p.setMode(m)}
          className={`block w-full rounded-lg border px-4 py-3.5 text-left transition-colors ${p.mode === m ? "border-accent bg-accent/10" : "border-line-strong hover:border-fg"}`}
        >
          <span className="kicker text-fg">{MODE_COPY[m].label}</span>
          <span className="mt-1 block text-sm text-muted">{MODE_COPY[m].blurb}</span>
        </button>
      ))}
      <p className="pt-1 text-[13px] text-muted">Both are always one tab away in your feed.</p>
    </div>
  );
}

// ── footer actions ────────────────────────────────────────────────────────────

function Footer(p: {
  step: number;
  pending: boolean;
  skillPhase: "pick" | "level";
  levelsDone: boolean;
  hasSkills: boolean;
  onInterests: () => void;
  onSwipeSkip: () => void;
  onSkillsConfirm: () => void;
  onLevelsDone: () => void;
  onSkillsSkip: () => void;
  onFinish: () => void;
}) {
  const primary = "btn-primary disabled:cursor-not-allowed disabled:opacity-40";
  const skip = "text-sm text-muted hover:text-fg";
  if (p.step === 0)
    return (
      <>
        <button type="button" className={skip} onClick={p.onInterests} disabled={p.pending}>Skip</button>
        <button type="button" className={primary} onClick={p.onInterests} disabled={p.pending}>{p.pending ? "Finding repos…" : "Continue"}</button>
      </>
    );
  if (p.step === 1)
    return (
      <>
        <span className="text-[13px] text-muted">Use ← and → on a keyboard</span>
        <button type="button" className={skip} onClick={p.onSwipeSkip}>Skip the rest</button>
      </>
    );
  if (p.step === 2 && p.skillPhase === "pick")
    return (
      <>
        <button type="button" className={skip} onClick={p.onSkillsSkip}>Skip</button>
        <button type="button" className={primary} onClick={p.onSkillsConfirm}>{p.hasSkills ? "Looks right" : "Continue"}</button>
      </>
    );
  if (p.step === 2)
    return (
      <>
        <span className="text-[13px] text-muted">{p.levelsDone ? "" : "Pick a level for each language"}</span>
        <button type="button" className={primary} onClick={p.onLevelsDone} disabled={!p.levelsDone}>Continue</button>
      </>
    );
  return (
    <>
      <span />
      <button type="button" className={primary} onClick={p.onFinish} disabled={p.pending}>{p.pending ? "Building your profile…" : "Finish setup"}</button>
    </>
  );
}
