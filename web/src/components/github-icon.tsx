/** Generic octocat-free "sign in" glyph: we avoid brand logos as decoration (SPEC §11). */
export function KeyIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <circle cx="5" cy="8" r="2.6" />
      <path d="M7.6 8H14M11.5 8v2.4M13.6 8v1.6" />
    </svg>
  );
}
