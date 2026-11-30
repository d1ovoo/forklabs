import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SignInButton } from "@/components/sign-in-button";
import { IsoScene, HERO_SCENE } from "@/components/iso-scene";
import { CardActions, RepoCard } from "@/components/repo-card";
import { ContributeArt, EarlyArt, HealthArt, UseArt } from "@/components/feature-art";
import { ForkMark } from "@/components/logo";

const FEATURES = [
  {
    kicker: "Use",
    title: "Tools you'd reach for",
    body: "Ranked by how close a repo's README sits to what you like, not by who starred it.",
    Art: UseArt,
  },
  {
    kicker: "Contribute",
    title: "Issues you can finish",
    body: "Each open issue is read for scope, clarity and how much of the codebase it needs, then matched to your level in that language.",
    Art: ContributeArt,
  },
  {
    kicker: "Health",
    title: "Maintainers who answer",
    body: "How fast outside issues get a reply, and how outside PRs are treated. Too little data counts as unknown, never as bad.",
    Art: HealthArt,
  },
  {
    kicker: "Early projects",
    title: "Small repos get a seat",
    body: "Young, active projects get in through their own door. In a small project your PR is seen, and reviewed sooner.",
    Art: EarlyArt,
  },
] as const;

// Hairline dividers for a 1 / 2 / 4 column grid inside one outlined frame.
const CELL_BORDERS = [
  "",
  "border-t sm:border-t-0 sm:border-l",
  "border-t lg:border-t-0 lg:border-l",
  "border-t sm:border-l lg:border-t-0",
];

export default function Home() {
  return (
    <>
      <SiteNav />

      <main className="flex-1 overflow-x-clip">
        <section className="relative mx-auto max-w-6xl px-5 pt-12 text-center sm:px-8 sm:pt-20">
          <h1 className="headline mx-auto max-w-[13ch] text-[44px] sm:text-[76px]">
            Find projects worth your time.
          </h1>
          <p className="mx-auto mt-6 max-w-[34rem] text-base leading-relaxed text-muted sm:text-[17px]">
            forklabs recommends GitHub repos you&apos;d actually use, and open issues you could
            realistically get merged in languages you write yourself. Every pick says why.
          </p>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
            <SignInButton />
            <a href="#how" className="btn-ghost">
              How it picks
            </a>
          </div>

          <div className="relative mx-auto mt-4 max-w-4xl">
            <IsoScene
              scene={HERO_SCENE}
              title="Repositories drawn as blocks joined by branch lines. One branch forks off to a glowing green block labelled your PR."
              className="mx-auto h-auto w-full max-w-[780px]"
            />
          </div>
        </section>

        <section id="how" className="mx-auto max-w-6xl scroll-mt-8 px-5 py-20 sm:px-8 sm:py-28">
          <div className="border border-line">
            <div className="flex flex-col gap-4 border-b border-line p-6 sm:flex-row sm:items-end sm:justify-between sm:p-10">
              <h2 className="headline max-w-[16ch] text-[34px] sm:text-[48px]">Two jobs, one feed.</h2>
              <p className="max-w-[26rem] text-[15px] leading-relaxed text-muted">
                GitHub&apos;s feed ranks by popularity. forklabs ranks by fit: what you&apos;d use,
                and where a pull request from you would actually land.
              </p>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES.map(({ kicker, title, body, Art }, k) => (
                <div key={kicker} className={`flex flex-col gap-3 border-line p-6 sm:p-7 ${CELL_BORDERS[k]}`}>
                  <Art />
                  <p className="kicker mt-3 text-accent">{kicker}</p>
                  <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
                  <p className="text-[14.5px] leading-relaxed text-muted">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section
          id="example"
          className="mx-auto grid max-w-6xl scroll-mt-8 grid-cols-[minmax(0,1fr)] items-center gap-12 px-5 pb-24 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-16"
        >
          <div>
            <h2 className="headline max-w-[14ch] text-[34px] sm:text-[48px]">Every card says why.</h2>
            <p className="mt-5 max-w-[30rem] text-[15px] leading-relaxed text-muted">
              Each pick shows the reasons behind it, how the maintainers treat outside contributors,
              and in Contribute mode the issues that fit your level. Save it, or say why it&apos;s
              not for you, and tomorrow&apos;s feed adjusts.
            </p>
            <dl className="mt-8 space-y-3 text-[14.5px] text-muted">
              {[
                ["Use", "Repos picked from what you like."],
                ["Contribute", "Repos plus issues you can finish."],
                ["Both", "One mixed feed, every card labelled."],
              ].map(([term, def]) => (
                <div key={term} className="flex gap-3">
                  <dt className="kicker mt-[3px] w-24 shrink-0 text-fg">{term}</dt>
                  <dd>{def}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div>
            <p className="kicker mb-3 text-muted">Example card, Contribute mode</p>
            <RepoCard
              name="tidewater/quill"
              description="A fast Markdown linter with safe autofix."
              why="Matches your interest in CLI tools · Rust · maintainer replies in ~2 days · 3 approachable issues"
              meta={["Rust", "active 2 days ago", "replies in ~2d"]}
              badges={["Early project"]}
              corner={<CardActions />}
              issues={[
                { number: 142, title: "Add a --quiet flag that hides the summary", difficulty: 2 },
                { number: 138, title: "Wrap long lines in error output", difficulty: 3 },
                { number: 131, title: "Respect NO_COLOR", difficulty: 1 },
              ]}
            />
          </div>
        </section>

        <section className="border-t border-line">
          <div className="mx-auto flex max-w-6xl flex-col items-center gap-6 px-5 py-20 text-center sm:px-8">
            <h2 className="headline max-w-[18ch] text-[32px] sm:text-[44px]">Setup takes under a minute.</h2>
            <p className="max-w-[30rem] text-[15px] leading-relaxed text-muted">
              Pick a few topics, swipe through ten repos, confirm the languages you write. Public
              GitHub data only, and nothing is ever written to your account.
            </p>
            <SignInButton />
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6 text-sm text-muted sm:px-8">
          <span className="flex items-center gap-2">
            <ForkMark className="h-4 w-4" /> forklabs
          </span>
          <span>Built on public GitHub data.</span>
          <Link href="/login" className="hover:text-fg">
            Sign in
          </Link>
        </div>
      </footer>
    </>
  );
}
