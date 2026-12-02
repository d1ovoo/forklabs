"use client";

/**
 * The feed as a swipe deck, one card at a time. Tinder for the verdict, TikTok for browsing:
 *   right = save, left = not for me, up = next card, down = previous card.
 * Desktop: drag with the mouse, the buttons, arrow keys, or the scroll wheel for next/previous.
 * Cards come a page at a time from loadFeedPage; the next page is fetched before you run out.
 */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { Mode } from "@forklabs/core";
import type { FeedFilters, FeedItem, FeedPage, FilterOptions } from "@/lib/feed";
import { Difficulty, IssuesHeading } from "@/components/repo-card";
import { loadFeedPage, recordDismissReason, recordFeedback, type DismissReason } from "./actions";
import { ReadmePanel } from "./readme-panel";
import { AsciiLoader } from "@/components/ascii-loader";
import type { SceneCrop } from "@/lib/ascii-landscape";

const WHY_NOT: { id: DismissReason; label: string }[] = [
  { id: "topic", label: "Not my topic" },
  { id: "language", label: "Wrong language" },
  { id: "too_hard", label: "Too hard" },
  { id: "inactive", label: "Looks inactive" },
];

/** Drag distances (px) and speed (px/ms) that count as a swipe. */
const SWIPE_X = 110;
const SWIPE_Y = 90;
const FLICK_SPEED = 0.55;
const EXIT_MS = 220;
const WHEEL_STEP = 60;
const WHEEL_COOLDOWN_MS = 450;
const WHY_SHOWN_MS = 7000;

type Dir = "left" | "right" | "up" | "down";
type Status = "saved" | "passed";

function ago(iso: string | null, now: number) {
  if (!iso) return null;
  const days = Math.floor((now - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "active today";
  if (days === 1) return "active yesterday";
  if (days < 30) return `active ${days} days ago`;
  return `active ${Math.floor(days / 30)} mo ago`;
}

export function SwipeDeck({ view, initial, now, loaderScene }: { view: Mode; initial: FeedPage; now: number; loaderScene: SceneCrop }) {
  const [items, setItems] = useState<FeedItem[]>(initial.items);
  const [cursor, setCursor] = useState<number | null>(initial.cursor);
  const [options] = useState<FilterOptions>(initial.options);
  const [total, setTotal] = useState(initial.total);
  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState<Map<number, Status>>(new Map());
  const [filters, setFilters] = useState<FeedFilters>({ langs: [], topics: [] });
  const [loading, setLoading] = useState(false);
  const [exit, setExit] = useState<Dir | null>(null);
  const [enter, setEnter] = useState<"up" | "down">("up");
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null);
  const [why, setWhy] = useState<{ id: number; name: string } | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [opened, setOpened] = useState<Set<number>>(new Set());
  const [, start] = useTransition();

  const current = items[index] ?? null;
  const upNext = items[index + 1] ?? null;
  const done = !current && cursor === null && !loading;

  // ---- loading ----
  const loadMore = useCallback(
    async (from: number, f: FeedFilters, replace: boolean) => {
      setLoading(true);
      try {
        const page = await loadFeedPage(view, from, f);
        if (!page) return;
        setItems((xs) => (replace ? page.items : [...xs, ...page.items.filter((p) => !xs.some((x) => x.id === p.id))]));
        setCursor(page.cursor);
        if (replace) setTotal(page.total);
      } finally {
        setLoading(false);
      }
    },
    [view],
  );

  // Fetch the next page while a few cards are still left (called when moving forward).
  const prefetch = (nextIndex: number) => {
    if (!loading && cursor !== null && items.length - nextIndex <= 3) void loadMore(cursor, filters, false);
  };

  const applyFilters = (next: FeedFilters) => {
    setFilters(next);
    setIndex(0);
    setItems([]);
    setCursor(0);
    void loadMore(0, next, true);
  };

  // ---- moves ----
  const go = useCallback(
    (dir: Dir) => {
      if (exit || preview !== null) return;
      if (dir === "down") {
        if (index === 0) return;
        setEnter("down");
        setIndex((i) => i - 1);
        return;
      }
      if (!current) return;
      if (dir === "right") {
        setStatus((s) => new Map(s).set(current.id, "saved"));
        start(async () => void (await recordFeedback(current.id, "save")));
      }
      if (dir === "left") {
        setStatus((s) => new Map(s).set(current.id, "passed"));
        setWhy({ id: current.id, name: current.fullName });
        start(async () => void (await recordFeedback(current.id, "dismiss")));
      }
      setExit(dir);
      prefetch(index + 1);
      window.setTimeout(() => {
        setExit(null);
        setDrag(null);
        setEnter("up");
        setIndex((i) => i + 1);
      }, EXIT_MS);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prefetch reads the latest render's state
    [current, exit, index, preview, loading, cursor, items.length, filters],
  );

  // Hide the "why not" bar after a while.
  useEffect(() => {
    if (!why) return;
    const t = window.setTimeout(() => setWhy(null), WHY_SHOWN_MS);
    return () => window.clearTimeout(t);
  }, [why]);

  // Keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (preview !== null || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const dir: Dir | null =
        e.key === "ArrowRight" ? "right"
        : e.key === "ArrowLeft" ? "left"
        : e.key === "ArrowDown" || e.key === "j" ? "up" // next card, like scrolling down a feed
        : e.key === "ArrowUp" || e.key === "k" ? "down"
        : null;
      if (!dir) return;
      e.preventDefault();
      go(dir);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, preview]);

  // Scroll wheel / trackpad: next and previous, one card per gesture.
  const wheel = useRef({ acc: 0, until: 0 });
  const onWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
    const w = wheel.current;
    if (performance.now() < w.until) return;
    w.acc += e.deltaY;
    if (Math.abs(w.acc) >= WHEEL_STEP) {
      go(w.acc > 0 ? "up" : "down");
      w.acc = 0;
      w.until = performance.now() + WHEEL_COOLDOWN_MS;
    }
  };

  // ---- dragging ----
  const start0 = useRef<{ x: number; y: number; t: number; axis: "x" | "y" | null; id: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (exit || (e.target as HTMLElement).closest("a,button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start0.current = { x: e.clientX, y: e.clientY, t: performance.now(), axis: null, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = start0.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.axis && Math.hypot(dx, dy) > 8) s.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    if (s.axis) setDrag(s.axis === "x" ? { dx, dy: dy * 0.15 } : { dx: 0, dy });
  };
  const onPointerUp = () => {
    const s = start0.current;
    start0.current = null;
    if (!s || !drag) return setDrag(null);
    const speed = Math.hypot(drag.dx, drag.dy) / Math.max(1, performance.now() - s.t);
    const flick = speed > FLICK_SPEED;
    if (s.axis === "x" && (Math.abs(drag.dx) > SWIPE_X || (flick && Math.abs(drag.dx) > 40))) return go(drag.dx > 0 ? "right" : "left");
    if (s.axis === "y" && (drag.dy < -SWIPE_Y || (flick && drag.dy < -40))) return go("up");
    if (s.axis === "y" && (drag.dy > SWIPE_Y || (flick && drag.dy > 40)) && index > 0) {
      setDrag(null);
      return go("down");
    }
    setDrag(null);
  };

  const transform =
    exit === "right" ? "translate(120vw, 40px) rotate(18deg)"
    : exit === "left" ? "translate(-120vw, 40px) rotate(-18deg)"
    : exit === "up" ? "translateY(-115%)"
    : drag ? `translate(${drag.dx}px, ${drag.dy}px) rotate(${drag.dx * 0.05}deg)`
    : "none";
  const lean = drag && Math.abs(drag.dx) > 20 ? (drag.dx > 0 ? "right" : "left") : exit === "right" || exit === "left" ? exit : null;
  const leanAmount = drag ? Math.min(1, Math.abs(drag.dx) / SWIPE_X) : exit ? 1 : 0;

  const openedPr = (id: number) => {
    setOpened((s) => new Set(s).add(id));
    start(async () => void (await recordFeedback(id, "contributed")));
  };

  // ---- render ----
  if (!initial.items.length && !filters.langs.length && !filters.topics.length) {
    return (
      <div className="mt-16 max-w-md">
        <h2 className="text-xl font-semibold tracking-tight">Your first picks are on their way</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          {view === "contribute"
            ? "Issues in repos near your interests are scored overnight. Check back tomorrow for your first issues."
            : "The repo pool fills up overnight. Check back tomorrow and your feed will be ready."}
        </p>
      </div>
    );
  }

  return (
    <>
      {preview !== null && <ReadmePanel repoId={preview} onClose={() => setPreview(null)} />}
      <FilterBar options={options} filters={filters} onChange={applyFilters} />

      <div className="mx-auto mt-5 w-full max-w-xl">
        <div className="mb-2 flex items-center justify-between font-mono text-[12px] text-muted">
          <span>{current ? `${Math.min(index + 1, total)} of ${total}` : ""}</span>
          <span className="hidden sm:inline">← not for me · save → · ↓ next</span>
        </div>

        <div className="relative h-[min(600px,calc(100dvh-300px))] min-h-[460px] select-none" onWheel={onWheel}>
          {upNext && (
            <div aria-hidden className="absolute inset-0 translate-y-3 scale-[0.96] opacity-50">
              <CardFace item={upNext} now={now} dim />
            </div>
          )}
          {current ? (
            <div
              key={current.id}
              className={`absolute inset-0 touch-none ${drag ? "" : "transition-transform duration-200 ease-out"} ${!drag && !exit ? (enter === "up" ? "deck-in-up" : "deck-in-down") : ""} cursor-grab active:cursor-grabbing`}
              style={{ transform }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => {
                start0.current = null;
                setDrag(null);
              }}
            >
              <CardFace
                item={current}
                now={now}
                status={status.get(current.id) ?? null}
                lean={lean}
                leanAmount={leanAmount}
                onPreview={() => setPreview(current.id)}
                opened={opened.has(current.id)}
                onOpenedPr={() => openedPr(current.id)}
              />
            </div>
          ) : (
            <div className="grid h-full place-items-center rounded-xl border border-dashed border-line-strong p-8 text-center">
              {done ? (
                <div className="max-w-sm">
                  <h2 className="text-xl font-semibold tracking-tight">{filters.langs.length || filters.topics.length ? "Nothing else matches these filters" : "That's everything for today"}</h2>
                  <p className="mt-2 text-[15px] leading-relaxed text-muted">
                    New picks arrive tomorrow, shaped by what you saved and passed on. Your saves are in the Saved tab.
                  </p>
                </div>
              ) : (
                <AsciiLoader scene={loaderScene} label="Loading the next picks" className="w-full" />
              )}
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-center gap-3">
          <RoundButton label="Previous" onClick={() => go("down")} disabled={index === 0} small>
            <path d="M4 10l4-4 4 4" />
          </RoundButton>
          <RoundButton label="Not for me" onClick={() => go("left")} disabled={!current}>
            <path d="M4 4l8 8M12 4l-8 8" />
          </RoundButton>
          <RoundButton label="Save" onClick={() => go("right")} disabled={!current} accent>
            <path d="M4 2.5h8v11L8 10.5 4 13.5z" strokeLinejoin="round" />
          </RoundButton>
          <RoundButton label="Next" onClick={() => go("up")} disabled={!current} small>
            <path d="M4 6l4 4 4-4" />
          </RoundButton>
        </div>
        <p className="mt-3 text-center text-[12.5px] text-muted sm:hidden">Swipe right to save, left to pass, up for the next one.</p>

        <div aria-live="polite" className="min-h-[52px]">
          {why && (
            <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2.5">
              <span className="text-[13px] text-muted">Why not {why.name.split("/")[1]}?</span>
              {WHY_NOT.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => {
                    const id = why.id;
                    setWhy(null);
                    start(async () => void (await recordDismissReason(id, w.id)));
                  }}
                  className="rounded-full border border-line-strong px-2.5 py-1 text-[12.5px] text-muted hover:border-fg hover:text-fg"
                >
                  {w.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function RoundButton(props: { label: string; onClick: () => void; disabled?: boolean; accent?: boolean; small?: boolean; children: React.ReactNode }) {
  const size = props.small ? "h-10 w-10" : "h-14 w-14";
  const tone = props.accent
    ? "border-accent text-accent-fg hover:bg-accent-strong hover:text-white"
    : "border-line-strong text-muted hover:border-fg hover:text-fg";
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      disabled={props.disabled}
      className={`grid ${size} place-items-center rounded-full border transition-colors disabled:pointer-events-none disabled:opacity-30 ${tone}`}
    >
      <svg viewBox="0 0 16 16" className={props.small ? "h-4 w-4" : "h-5 w-5"} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
        {props.children}
      </svg>
    </button>
  );
}

function CardFace(props: {
  item: FeedItem;
  now: number;
  dim?: boolean;
  status?: Status | null;
  lean?: "left" | "right" | null;
  leanAmount?: number;
  onPreview?: () => void;
  opened?: boolean;
  onOpenedPr?: () => void;
}) {
  const { item: it, now } = props;
  const meta = [it.language, `${it.stars.toLocaleString("en")} stars`, ago(it.pushedAt, now), it.reply].filter((m): m is string => !!m);
  return (
    <article className="clip-corner relative h-full bg-line p-px">
      <div className="clip-corner flex h-full flex-col overflow-hidden bg-surface p-5 sm:p-6">
        {/* Verdict stamps while dragging */}
        {props.lean && (
          <span
            aria-hidden
            className={`pointer-events-none absolute top-[30%] z-10 rounded-md border-2 bg-surface/80 px-4 py-1.5 font-mono text-[18px] font-semibold tracking-[0.08em] uppercase ${props.lean === "right" ? "left-6 -rotate-12 border-accent text-accent-fg" : "right-6 rotate-12 border-[#ff8a80] text-[#ff8a80]"}`}
            style={{ opacity: props.leanAmount }}
          >
            {props.lean === "right" ? "Save" : "Not for me"}
          </span>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {it.stretch && <span className="kicker rounded-full border border-accent/50 px-2 py-0.5 text-[10px] text-accent-fg">Stretch</span>}
          {it.isEarly && <span className="kicker rounded-full border border-line-strong px-2 py-0.5 text-[10px] text-muted">Early project</span>}
          {it.showHn && (
            <a
              href={`https://news.ycombinator.com/item?id=${it.showHn.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="kicker rounded-full border border-[#ff9a4d]/60 px-2 py-0.5 text-[10px] text-[#ffb27a] hover:border-[#ffb27a]"
              title="Open the Show HN discussion"
            >
              Show HN · {it.showHn.points} pts
            </a>
          )}
          {props.status && (
            <span className={`kicker rounded-full px-2 py-0.5 text-[10px] ${props.status === "saved" ? "bg-accent-strong text-white" : "border border-line-strong text-muted"}`}>
              {props.status === "saved" ? "Saved" : "Passed"}
            </span>
          )}
        </div>

        <div className="mt-3 flex items-center gap-2">
          <button type="button" onClick={props.onPreview} className="kicker min-w-0 truncate text-left text-[15px] text-fg hover:text-accent-fg">
            {it.fullName}
          </button>
          <a href={`https://github.com/${it.fullName}`} target="_blank" rel="noopener noreferrer" aria-label={`${it.fullName} on GitHub`} className="shrink-0 text-muted hover:text-fg">
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M6 3H3v10h10v-3M9 3h4v4M13 3L7 9" /></svg>
          </a>
        </div>
        <p className="mt-2 line-clamp-3 text-[16px] leading-snug text-fg/90">{it.description ?? "No description."}</p>
        {it.why && <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-accent-fg">{it.why}</p>}

        <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="Details">
          {meta.map((m) => (
            <li key={m} className="rounded-md bg-raised px-2 py-1 font-mono text-[11.5px] text-muted">{m}</li>
          ))}
        </ul>

        {it.issues && it.issues.length > 0 && (
          <div className="mt-4 min-h-0 overflow-hidden rounded-md border border-line bg-ink/70 font-mono text-[12px]">
            <IssuesHeading />
            <ul>
              {it.issues.map((iss) => (
                <li key={iss.number} className="border-b border-line last:border-b-0">
                  <a href={iss.url} target="_blank" rel="noopener noreferrer" className="block px-3 py-2.5 hover:bg-raised">
                    <span className="flex items-center gap-3">
                      <span className="w-10 shrink-0 text-muted">#{iss.number}</span>
                      <span className="min-w-0 flex-1 truncate text-fg/90">{iss.title}</span>
                      <Difficulty level={iss.knowledge} />
                    </span>
                    {iss.summary && <span className="mt-1 line-clamp-1 block pl-[3.25rem] font-sans text-[12.5px] leading-snug text-muted">{iss.summary}</span>}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!props.dim && (
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4">
            <button type="button" onClick={props.onPreview} className="text-[13px] text-muted underline-offset-4 hover:text-fg hover:underline">
              Read the README
            </button>
            {it.kind === "contribute" && (
              <button
                type="button"
                disabled={props.opened}
                onClick={props.onOpenedPr}
                className="text-[13px] text-muted underline-offset-4 hover:text-fg hover:underline disabled:text-accent-fg disabled:no-underline"
              >
                {props.opened ? "Noted. Good luck with the PR" : "I opened a PR here"}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

function FilterBar({ options, filters, onChange }: { options: FilterOptions; filters: FeedFilters; onChange: (f: FeedFilters) => void }) {
  if (options.langs.length < 2 && options.topics.length === 0) return null;
  const toggle = (key: "langs" | "topics", v: string) => {
    const set = new Set(filters[key]);
    if (set.has(v)) set.delete(v);
    else set.add(v);
    onChange({ ...filters, [key]: [...set] });
  };
  const any = filters.langs.length + filters.topics.length > 0;
  return (
    <div className="mx-auto mt-6 flex max-w-xl gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label="Filter picks">
      {any && (
        <button type="button" onClick={() => onChange({ langs: [], topics: [] })} className="shrink-0 rounded-full px-2.5 py-1 font-mono text-[12px] text-muted hover:text-fg">
          Clear
        </button>
      )}
      {options.langs.length > 1 &&
        options.langs.map(([l, c]) => <Chip key={`l:${l}`} on={filters.langs.includes(l)} onClick={() => toggle("langs", l)} label={l} count={c} />)}
      {options.topics.map(([t, c]) => (
        <Chip key={`t:${t}`} on={filters.topics.includes(t)} onClick={() => toggle("topics", t)} label={`#${t}`} count={c} />
      ))}
    </div>
  );
}

function Chip({ on, onClick, label, count }: { on: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`shrink-0 rounded-full border px-3 py-1 font-mono text-[12px] transition-colors ${on ? "border-accent bg-accent/15 text-fg" : "border-line-strong text-muted hover:border-fg hover:text-fg"}`}
    >
      {label} <span className={on ? "text-accent-fg" : "text-muted/70"}>{count}</span>
    </button>
  );
}

