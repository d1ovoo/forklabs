import Link from "next/link";
import { Logo } from "./logo";

export function SiteNav() {
  return (
    <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
      <Logo />
      <nav aria-label="Main" className="absolute left-1/2 hidden -translate-x-1/2 gap-8 text-sm text-muted md:flex">
        <a href="#how" className="transition-colors hover:text-fg">How it picks</a>
        <a href="#example" className="transition-colors hover:text-fg">Example</a>
      </nav>
      <Link
        href="/login"
        className="rounded-full border border-line-strong px-4 py-2 text-sm text-fg transition-colors hover:border-fg"
      >
        Sign in
      </Link>
    </header>
  );
}
