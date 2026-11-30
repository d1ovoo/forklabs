import Link from "next/link";

export function ForkMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M5.5 5v2.5c0 3 4.5 3 4.5 6V16" />
        <path d="M14.5 5v2.5c0 3-4.5 3-4.5 6" />
      </g>
      <circle cx="5.5" cy="4.2" r="1.9" fill="currentColor" />
      <circle cx="14.5" cy="4.2" r="1.9" fill="#3ddc97" />
      <circle cx="10" cy="16.4" r="1.9" fill="currentColor" />
    </svg>
  );
}

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 text-fg" aria-label="forkable home">
      <ForkMark />
      <span className="font-mono text-[15px] font-medium tracking-tight">forkable</span>
    </Link>
  );
}
