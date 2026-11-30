import Link from "next/link";

/**
 * The forklabs mark: three faceted blades around a hollow hub, each tip split in two.
 * Source of truth: docs/brand/forklabs-mark.svg (regenerate assets from there).
 */
const MARK_VIEWBOX = "1.489 2.2 41.473 41.473";
const MARK_PATH =
  "M22.861 20.796L19.2 10.5L24.2 2.6L27.6 9.4L35.4 5.2L30.4 17.8L26.442 21.634A3.4 3.4 0 0 0 22.861 20.796ZM27.344 24.615L38.091 26.593L42.433 34.873L34.844 34.418L34.581 43.273L26.169 32.643L24.828 27.298A3.4 3.4 0 0 0 27.344 24.615ZM21.795 26.588L14.709 34.907L5.367 34.527L9.556 28.182L2.019 23.527L15.431 21.557L20.73 23.068A3.4 3.4 0 0 0 21.795 26.588Z";

export function BrandMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox={MARK_VIEWBOX} className={className} aria-hidden="true">
      <path d={MARK_PATH} fill="currentColor" stroke="currentColor" strokeWidth="0.8" strokeLinejoin="round" />
    </svg>
  );
}

/** Mark + wordmark. The wordmark is always Martian Mono. */
export function Wordmark({ size = "md" }: { size?: "sm" | "md" }) {
  const sm = size === "sm";
  return (
    <span className="flex items-center gap-2.5 text-fg">
      <BrandMark className={sm ? "h-4 w-4" : "h-[22px] w-[22px]"} />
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
