import Link from "next/link";
import { Logo } from "@/components/logo";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col px-5 py-5 sm:px-8">
      <Logo />
      <main className="flex flex-1 items-center justify-center py-12">
        <div className="w-full max-w-[440px] rounded-xl border border-line bg-surface p-7 sm:p-8">
          <p className="kicker text-muted">404</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">There&apos;s nothing at this address</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">The link may be old or mistyped.</p>
          <div className="mt-7 flex flex-wrap items-center gap-4">
            <Link href="/feed" className="btn-primary">Go to your feed</Link>
            <Link href="/" className="text-sm text-muted hover:text-fg">Home</Link>
          </div>
        </div>
      </main>
    </div>
  );
}
