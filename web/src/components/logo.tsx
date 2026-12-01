import Link from "next/link";

/**
 * The forklabs mark: three faceted blades around a hollow hub, each tip split in two, corners softened.
 * Source of truth: docs/brand/forklabs-mark.svg (regenerate assets from there).
 */
export const MARK_VIEWBOX = "0.689 1.4 43.073 43.073";
export const MARK_PATH =
  "M22.526 19.854L19.2 10.5L24.2 2.6L27.6 9.4L35.4 5.2L30.4 17.8L27.16 20.939A4.4 4.4 0 0 0 22.526 19.854ZM28.327 24.796L38.091 26.593L42.433 34.873L34.844 34.418L34.581 43.273L26.169 32.643L25.071 28.268A4.4 4.4 0 0 0 28.327 24.796ZM21.147 27.349L14.709 34.907L5.367 34.527L9.556 28.182L2.019 23.527L15.431 21.557L19.769 22.794A4.4 4.4 0 0 0 21.147 27.349Z";

export function BrandMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox={MARK_VIEWBOX} className={className} aria-hidden="true">
      <path d={MARK_PATH} fill="currentColor" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
    </svg>
  );
}

/** Mark + wordmark. The wordmark is always Martian Mono. */
export function Wordmark({ size = "md" }: { size?: "sm" | "md" }) {
  const sm = size === "sm";
  return (
    <span className="flex items-center gap-2.5 text-fg">
      <BrandMark className={`text-accent-fg ${sm ? "h-4 w-4" : "h-[22px] w-[22px]"}`} />
      <span className={`font-brand font-medium tracking-[-0.05em] ${sm ? "text-[14px]" : "text-[17px]"}`}>forklabs</span>
    </span>
  );
}

export function Logo() {
  return (
    <Link href="/" aria-label="forklabs home" className="rounded-md">
      <Wordmark />
    </Link>
  );
}
