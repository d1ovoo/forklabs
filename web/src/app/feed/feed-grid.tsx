"use client";

import { useCallback, useState, useTransition } from "react";
import type { Mode } from "@forklabs/core";
import type { FeedItem } from "@/lib/feed";
import { recordDismissReason, recordFeedback, removeSaved, type DismissReason } from "./actions";
import { ReadmePanel } from "./readme-panel";

const WHY_NOT: { id: DismissReason; label: string }[] = [
  { id: "topic", label: "Not my topic" },
  { id: "language", label: "Wrong language" },
  { id: "too_hard", label: "Too hard" },
  { id: "inactive", label: "Looks inactive" },
];

/** `now` comes from the server render, so the client never reads the clock while rendering. */
function ago(iso: string | null, now: number) {
  if (!iso) return null;
  const days = Math.floor((now - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "active today";
  if (days === 1) return "active yesterday";
  if (days < 30) return `active ${days} days ago`;
  return `active ${Math.floor(days / 30)} mo ago`;
}

export function FeedGrid({ initialItems, variant, mode, now }: { initialItems: FeedItem[]; variant: "today" | "saved"; mode: Mode; now: number }) {
  const [items, setItems] = useState(initialItems);
  const [saved, setSaved] = useState<Set<number>>(new Set(variant === "saved" ? initialItems.map((i) => i.id) : []));
  const [askWhy, setAskWhy] = useState<number | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const closePreview = useCallback(() => setPreview(null), []);
  const [, start] = useTransition();

  const drop = (id: number) => setItems((xs) => xs.filter((x) => x.id !== id));

  const toggleSave = (id: number) => {
    const isSaved = saved.has(id);
    setSaved((s) => {
      const n = new Set(s);
      if (isSaved) n.delete(id);
      else n.add(id);
      return n;
    });
    start(async () => {
      if (isSaved) {
        await removeSaved(id);
        if (variant === "saved") drop(id);
      } else await recordFeedback(id, "save");
    });
  };

  const [opened, setOpened] = useState<Set<number>>(new Set());
  const openedPr = (id: number) => {
    setOpened((s) => new Set(s).add(id));
    start(async () => void (await recordFeedback(id, "contributed")));
  };

  const dismiss = (id: number) => {
    setAskWhy(id);
    start(async () => void (await recordFeedback(id, "dismiss")));
  };

  const answerWhy = (id: number, reason: DismissReason | null) => {
    setAskWhy(null);
    drop(id);
    if (reason) start(async () => void (await recordDismissReason(id, reason)));
  };

  if (items.length === 0) {
    return (
      <div className="mt-16 max-w-md">
        <h2 className="text-xl font-semibold tracking-tight">
          {variant === "saved" ? "Nothing saved yet" : initialItems.length ? "That's today's picks" : "Your first picks are on their way"}
        </h2>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          {variant === "saved"
            ? "Save repos from Today and they'll wait for you here."
            : initialItems.length
              ? "New picks arrive tomorrow, shaped by what you saved and skipped."
              : mode === "contribute"
                ? "Issues in repos near your interests are scored overnight. Check back tomorrow for your first issues."
                : "The repo pool fills up overnight. Check back tomorrow and your feed will be ready."}
        </p>
      </div>
    );
  }

  return (
    <>
    {preview !== null && <ReadmePanel repoId={preview} onClose={closePreview} />}
    <ul className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
      {items.map((it) => (
        <li key={it.id} className="clip-corner bg-line p-px">
          <article className="clip-corner flex h-full flex-col bg-surface p-5">
            {askWhy === it.id ? (
              <div className="flex flex-1 flex-col">
                <p className="kicker text-muted">Not for you. Why? (optional)</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {WHY_NOT.map((w) => (
                    <button key={w.id} type="button" onClick={() => answerWhy(it.id, w.id)} className="rounded-full border border-line-strong px-3 py-1.5 text-sm text-muted hover:border-fg hover:text-fg">
                      {w.label}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => answerWhy(it.id, null)} className="mt-auto self-start pt-4 text-sm text-muted hover:text-fg">
                  Skip
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={() => setPreview(it.id)} className="kicker truncate text-left text-[13px] text-fg hover:text-accent-fg">
                        {it.fullName}
                      </button>
                      <a href={`https://github.com/${it.fullName}`} target="_blank" rel="noopener noreferrer" aria-label={`${it.fullName} on GitHub`} className="shrink-0 text-muted hover:text-fg">
                        <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M6 3H3v10h10v-3M9 3h4v4M13 3L7 9" /></svg>
                      </a>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {mode === "both" && variant === "today" && (
                        <span className={`kicker rounded-full px-2 py-0.5 text-[10px] ${it.kind === "contribute" ? "bg-accent/15 text-accent-fg" : "border border-line-strong text-muted"}`}>
                          {it.kind === "contribute" ? "Contribute" : "Use"}
                        </span>
                      )}
                      {it.stretch && <span className="kicker rounded-full border border-accent/50 px-2 py-0.5 text-[10px] text-accent-fg">Stretch</span>}
                      {it.isEarly && <span className="kicker rounded-full border border-line-strong px-2 py-0.5 text-[10px] text-muted">Early project</span>}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      aria-label={saved.has(it.id) ? "Remove from saved" : "Save"}
                      aria-pressed={saved.has(it.id)}
                      onClick={() => toggleSave(it.id)}
                      className={`grid h-8 w-8 place-items-center rounded-full border transition-colors ${saved.has(it.id) ? "border-accent bg-accent-strong text-white" : "border-line-strong text-muted hover:border-accent hover:text-accent-fg"}`}
                    >
                      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill={saved.has(it.id) ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 2.5h8v11L8 10.5 4 13.5z" strokeLinejoin="round" /></svg>
                    </button>
                    {variant === "today" && (
                      <button type="button" aria-label="Not interested" onClick={() => dismiss(it.id)} className="grid h-8 w-8 place-items-center rounded-full border border-line-strong text-muted transition-colors hover:border-fg hover:text-fg">
                        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                      </button>
                    )}
                  </div>
                </div>
                <button type="button" onClick={() => setPreview(it.id)} className="mt-3 text-left text-[15px] leading-snug text-fg/90 hover:text-fg">
                  {it.description ?? "No description."}
                  <span className="kicker mt-2 block text-[10.5px] text-muted">Read the README</span>
                </button>
                {it.why && <p className="mt-3 text-sm leading-relaxed text-accent-fg">{it.why}</p>}
                {it.issues && it.issues.length > 0 && (
                  <div className="mt-4 rounded-md border border-line bg-ink/70 font-mono text-[12px]">
                    <p className="border-b border-line px-3 py-2 text-[10.5px] tracking-[0.08em] text-muted uppercase">Issues at your level</p>
                    <ul>
                      {it.issues.map((iss) => (
                        <li key={iss.number} className="border-b border-line last:border-b-0">
                          <a href={iss.url} target="_blank" rel="noopener noreferrer" className="block px-3 py-2.5 hover:bg-raised">
                            <span className="flex items-center gap-3">
                              <span className="w-10 shrink-0 text-muted">#{iss.number}</span>
                              <span className="min-w-0 flex-1 truncate text-fg/90">{iss.title}</span>
                              <span className="flex shrink-0 gap-[3px]" role="img" aria-label={`Difficulty ${iss.knowledge} of 5`}>
                                {[1, 2, 3, 4, 5].map((n) => (
                                  <span key={n} className={`h-[7px] w-[7px] ${n <= iss.knowledge ? "bg-accent" : "border border-line-strong"}`} />
                                ))}
                              </span>
                            </span>
                            {iss.summary && <span className="mt-1 block pl-[3.25rem] font-sans text-[12.5px] leading-snug text-muted">{iss.summary}</span>}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {it.kind === "contribute" && variant === "today" && (
                  <button
                    type="button"
                    disabled={opened.has(it.id)}
                    onClick={() => openedPr(it.id)}
                    className="mt-3 self-start text-[13px] text-muted hover:text-accent-fg disabled:text-accent-fg"
                  >
                    {opened.has(it.id) ? "Nice. Noted that you opened a PR." : "I opened a PR here"}
                  </button>
                )}
                <ul className="mt-auto flex flex-wrap gap-2 pt-4" aria-label="Details">
                  {it.language && <li className="rounded-md bg-raised px-2 py-1 font-mono text-[11.5px] text-muted">{it.language}</li>}
                  <li className="rounded-md bg-raised px-2 py-1 font-mono text-[11.5px] text-muted">★ {it.stars.toLocaleString("en")}</li>
                  {it.reply && <li className="rounded-md bg-raised px-2 py-1 font-mono text-[11.5px] text-muted">{it.reply}</li>}
                  {ago(it.pushedAt, now) && <li className="rounded-md bg-raised px-2 py-1 font-mono text-[11.5px] text-muted">{ago(it.pushedAt, now)}</li>}
                </ul>
              </>
            )}
          </article>
        </li>
      ))}
    </ul>
    </>
  );
}
