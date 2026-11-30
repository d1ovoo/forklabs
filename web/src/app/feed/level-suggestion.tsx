"use client";

import { useState, useTransition } from "react";
import { SKILL_LEVEL_COPY, type LevelSuggestion } from "@forklabs/core";
import { applyLevelSuggestion, dismissLevelSuggestion } from "./actions";

/** One-line prompt after repeated "too hard" answers (SPEC §3). Never applied without a click. */
export function LevelSuggestions({ suggestions }: { suggestions: LevelSuggestion[] }) {
  const [open, setOpen] = useState(suggestions);
  const [, start] = useTransition();
  if (!open.length) return null;
  const s = open[0]!;
  const done = () => setOpen((xs) => xs.slice(1));
  return (
    <div role="status" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent/40 bg-accent/10 px-4 py-3 text-sm">
      <p>
        You&apos;ve marked a few <span className="font-mono">{s.skill}</span> issues as too hard. Change your level from{" "}
        {SKILL_LEVEL_COPY[s.from].label} to {SKILL_LEVEL_COPY[s.to].label}?
      </p>
      <div className="flex gap-2">
        <button type="button" className="btn-ghost" onClick={() => (done(), start(async () => void (await dismissLevelSuggestion(s.skill, s.to))))}>
          Not now
        </button>
        <button
          type="button"
          className="rounded-full bg-accent-strong px-4 py-1.5 text-white hover:bg-accent"
          onClick={() => (done(), start(async () => void (await applyLevelSuggestion(s.skill, s.to))))}
        >
          Lower it
        </button>
      </div>
    </div>
  );
}
