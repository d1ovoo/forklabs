# forklabs

A website that recommends GitHub projects to **use** or to **contribute to**. It is built to fix GitHub's popularity-driven feed. The full design is in `docs/SPEC.md`. Read it before starting any feature, and keep it updated when a decision changes.

## Hard constraints
- **Everything must stay on free tiers.** Do not add any service, package or feature that needs a credit card or a paid plan. If a feature can't be done for free, stop and ask me.
- Hosting: **Vercel Hobby** (web app). Data, auth, vector search: **Supabase Free**. Heavy batch work: **GitHub Actions** (public repo, scheduled workflow).
- LLM: **Groq free tier, a Qwen model** (model ID in env var `LLM_MODEL`, so it can be swapped). Fallback provider: Gemini Flash-Lite free tier. LLM calls happen **only in the nightly pipeline**, never on a user request.
- Embeddings: **gte-small (384 dims)** everywhere. Use the same model in the pipeline and at query time, or the vectors can't be compared.
- If something is unclear or there are two reasonable ways to do it, **ask me first** instead of guessing.

## Stack (TypeScript everywhere, one language for the whole repo)
- pnpm workspace monorepo.
- `web/`: Next.js (App Router) + TypeScript + Tailwind, deployed on Vercel.
- `packages/core/`: shared types, scoring and ranking code, used by both `web` and `pipeline`.
- `supabase/`: SQL migrations (Postgres + pgvector), Row Level Security policies, Edge Functions.
- `pipeline/`: Node 22 + TypeScript (run with `tsx`) nightly job, run by `.github/workflows/nightly.yml`. Embeddings via `@huggingface/transformers` with `Supabase/gte-small`.
- Auth: Supabase Auth with the GitHub provider.

## Repo notes (things that bite)
- Package manager is pnpm 12. `pnpm pipeline` is a pnpm built-in, so the nightly job runs with `pnpm nightly`.
- Next.js 16 with Cache Components: any read of cookies/session must sit inside `<Suspense>` (build error otherwise). The session is refreshed in `web/src/proxy.ts` (Next 16 renamed `middleware.ts` to `proxy.ts`). Bundled Next docs: `web/node_modules/next/dist/docs/`.
- `web` typecheck runs `next typegen` first so `PageProps`/`LayoutProps` exist.
- If a Tailwind theme change in `globals.css` doesn't show up in dev, delete `web/.next` (Turbopack's cache survives restarts).
- Supabase project ref: `zgpiqmtkbsaasnimrvlb` (eu-central-1). Migrations live in `supabase/migrations/` and are applied in filename order.

## UI
Follow `docs/SPEC.md` §11. Accent colour is forklabs blue `#337AFF` (it replaced the original terminal green). Logo: `docs/brand/` (mark SVG/PNG); in code `BrandMark` / `Wordmark` in `web/src/components/logo.tsx`. The wordmark is always Martian Mono 500, lowercase `forklabs`. Reference screenshots are in `docs/design-refs/`: take the style from them, but don't copy any one of them. Use the frontend-design skill if it's available.

## Free-tier limits to respect (check `docs/SPEC.md` §8)
- Supabase Free: 500 MB database. Store aggregates, never raw event data. Keep the candidate pool capped.
- GitHub API: GraphQL server time is rate-limited separately from points. Commit history is the expensive call (~0.2 s per repo); keep it budgeted (see `docs/SPEC.md` §5).
- Vercel Hobby: functions are short, and cron jobs run at most once a day. No heavy work in API routes.
- Groq free: about 1,000 requests and about 200K tokens per day, per model. Batch issues into one call, cache results, and never re-score an issue that hasn't changed.

## Conventions
- Secrets go only in env vars (`.env.local`, Vercel env, GitHub Actions secrets). Never commit them.
- Every table has RLS enabled. User data is only readable by its owner.
- Every scoring formula lives in one place, `packages/core/scoring.ts`, with its weights as named constants. Both `web` and `pipeline` import from there.
- Small commits, one feature at a time, following the order in `docs/SPEC.md` §9.
