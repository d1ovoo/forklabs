import type { ReactNode } from "react";

export type IssueRow = { number: number; title: string; difficulty: 1 | 2 | 3 | 4 | 5 };

export type RepoCardProps = {
  name: string;
  description: string;
  why: string;
  meta: string[];
  badges?: string[];
  issues?: IssueRow[];
  corner?: ReactNode;
};

/** Difficulty squares: filled = harder. Hover (or the column heading) explains them. */
export function Difficulty({ level }: { level: number }) {
  const label = `Difficulty ${level} of 5: how much of the codebase you need to understand`;
  return (
    <span className="flex shrink-0 gap-[3px]" aria-label={label} title={label} role="img">
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={`h-[7px] w-[7px] ${n <= level ? "bg-accent" : "border border-line-strong"}`} />
      ))}
    </span>
  );
}

/** Feed card (SPEC §11): hairline border, clipped corner, mono name, accent "why" line. */
export function RepoCard({ name, description, why, meta, badges = [], issues = [], corner }: RepoCardProps) {
  return (
    <article className="clip-corner bg-line p-px">
      <div className="clip-corner bg-surface p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="kicker truncate text-[13px] text-fg">{name}</h3>
              {badges.map((b) => (
                <span key={b} className="kicker rounded-full border border-line-strong px-2 py-0.5 text-[10px] text-muted">
                  {b}
                </span>
              ))}
            </div>
            <p className="mt-2 text-[15px] leading-snug text-fg/90">{description}</p>
          </div>
          {corner}
        </div>

        <p className="mt-4 text-sm leading-relaxed text-accent-fg">{why}</p>

        <ul className="mt-4 flex flex-wrap gap-2" aria-label="Details">
          {meta.map((m) => (
            <li key={m} className="rounded-md bg-raised px-2 py-1 font-mono text-[11.5px] text-muted">{m}</li>
          ))}
        </ul>

        {issues.length > 0 && (
          <div className="mt-5 rounded-md border border-line bg-ink/70 font-mono text-[12.5px]">
            <IssuesHeading />
            <ul>
              {issues.map((iss) => (
                <li key={iss.number} className="flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0">
                  <span className="w-10 shrink-0 text-muted">#{iss.number}</span>
                  <span className="min-w-0 flex-1 truncate text-fg/90">{iss.title}</span>
                  <Difficulty level={iss.difficulty} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </article>
  );
}

/** Heading row of an issue list, naming the difficulty column. */
export function IssuesHeading() {
  return (
    <p className="flex items-center justify-between gap-3 border-b border-line px-3 py-2 text-[10.5px] tracking-[0.08em] text-muted uppercase">
      <span>Issues at your level</span>
      <span>Difficulty</span>
    </p>
  );
}

export function CardActions() {
  return (
    <div className="flex shrink-0 gap-1.5">
      <button type="button" aria-label="Save" className="grid h-8 w-8 place-items-center rounded-full border border-line-strong text-muted transition-colors hover:border-accent hover:text-accent-fg">
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 2.5h8v11L8 10.5 4 13.5z" strokeLinejoin="round" /></svg>
      </button>
      <button type="button" aria-label="Not interested" className="grid h-8 w-8 place-items-center rounded-full border border-line-strong text-muted transition-colors hover:border-fg hover:text-fg">
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </div>
  );
}
