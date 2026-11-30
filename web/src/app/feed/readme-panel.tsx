"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { getReadme, type ReadmeResult } from "./readme";

/**
 * Side panel with a repo's README, so checking a pick doesn't mean leaving forklabs.
 * Raw HTML in READMEs (centered logos etc.) is allowed but sanitised; relative image and link
 * paths are pointed at GitHub.
 */
export function ReadmePanel({ repoId, onClose, initial = null }: { repoId: number; onClose: () => void; initial?: ReadmeResult | null }) {
  const [result, setResult] = useState<ReadmeResult | null>(initial);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (initial) return;
    let live = true;
    getReadme(repoId).then((r) => live && setResult(r));
    return () => {
      live = false;
    };
  }, [repoId, initial]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const name = result?.fullName ?? "README";
  const dir = result?.ok ? result.readmePath.split("/").slice(0, -1).join("/") : "";
  const base = result?.ok ? `${result.fullName}/HEAD/${dir ? `${dir}/` : ""}` : "";

  const transform = (url: string, key: string) => {
    if (!result?.ok || /^(https?:|mailto:|#)/i.test(url)) return defaultUrlTransform(url);
    const clean = url.replace(/^\.\//, "").replace(/^\//, "");
    return key === "src"
      ? `https://raw.githubusercontent.com/${base}${clean}`
      : `https://github.com/${result.fullName}/blob/HEAD/${dir ? `${dir}/` : ""}${clean}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={`${name} README`}>
      <button type="button" aria-label="Close" className="absolute inset-0 bg-ink/70 backdrop-blur-[2px]" onClick={onClose} tabIndex={-1} />
      <aside className="relative flex h-full w-full max-w-[760px] flex-col border-l border-line bg-surface shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-7">
          <h2 className="kicker truncate text-[13px] text-fg">{name}</h2>
          <div className="flex shrink-0 items-center gap-2">
            {result?.ok && result.homepage && (
              <a href={result.homepage} target="_blank" rel="noopener noreferrer" className="btn-ghost">Website</a>
            )}
            {result?.fullName && (
              <a href={`https://github.com/${result.fullName}`} target="_blank" rel="noopener noreferrer" className="btn-ghost">GitHub</a>
            )}
            <button ref={closeRef} type="button" onClick={onClose} aria-label="Close README" className="grid h-9 w-9 place-items-center rounded-full border border-line-strong text-muted hover:border-fg hover:text-fg">
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </button>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-7">
          {!result && (
            <div className="space-y-3" aria-busy="true" aria-label="Loading README">
              {[90, 70, 80, 40, 85, 60].map((w, i) => (
                <div key={i} className="h-4 animate-pulse rounded bg-raised" style={{ width: `${w}%` }} />
              ))}
            </div>
          )}
          {result && !result.ok && (
            <p className="text-[15px] text-muted">
              This README couldn&apos;t be loaded here.{" "}
              {result.fullName && (
                <a className="text-accent-fg underline-offset-4 hover:underline" href={`https://github.com/${result.fullName}`} target="_blank" rel="noopener noreferrer">
                  Open it on GitHub
                </a>
              )}
            </p>
          )}
          {result?.ok && (
            <article className="prose prose-invert max-w-none prose-headings:tracking-tight prose-a:text-accent-fg prose-img:inline-block prose-img:my-1 prose-pre:bg-ink prose-pre:border prose-pre:border-line prose-code:before:content-none prose-code:after:content-none">
              <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, rehypeSanitize]} urlTransform={transform}>
                {result.markdown}
              </ReactMarkdown>
            </article>
          )}
        </div>
      </aside>
    </div>
  );
}
