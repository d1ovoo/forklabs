import { Logo } from "./logo";
import { NavCta } from "./session-cta";

export function SiteNav() {
  return (
    <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
      <Logo />
      <nav aria-label="Main" className="absolute left-1/2 hidden -translate-x-1/2 gap-8 text-sm text-muted md:flex">
        <a href="#how" className="transition-colors hover:text-fg">How it picks</a>
        <a href="#example" className="transition-colors hover:text-fg">Example</a>
      </nav>
      <NavCta />
    </header>
  );
}
