# forklabs

Recommends GitHub projects to **use**, and projects (with specific issues) you could realistically **contribute** to, in languages you write yourself. Every recommendation says why it was picked.

Design: [`docs/SPEC.md`](docs/SPEC.md). Working rules: [`CLAUDE.md`](CLAUDE.md).

## Layout

| Path | What |
|---|---|
| `web/` | Next.js 16 (App Router, Cache Components) + Tailwind 4. Deployed on Vercel Hobby. |
| `packages/core/` | Shared types, and `scoring.ts`: the one home of every scoring weight and formula. |
| `pipeline/` | Nightly Node 22 + TypeScript job (GitHub search → candidate pool → README embeddings → scoring). Run by GitHub Actions. |
| `supabase/migrations/` | Postgres + pgvector schema and RLS policies. |

Everything runs on free tiers (Supabase Free, Vercel Hobby, GitHub Actions, Groq free).

## Local setup

```sh
pnpm install
cp web/.env.example web/.env.local      # fill in the publishable key
pnpm dev                                # http://localhost:3000
```

Other scripts: `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm nightly` (pipeline; `pnpm pipeline` is a pnpm built-in).

## GitHub sign-in (one-time)

1. GitHub → Settings → Developer settings → **OAuth Apps → New OAuth App**
   - Homepage URL: `https://forklabs.vercel.app`
   - Authorization callback URL: `https://zgpiqmtkbsaasnimrvlb.supabase.co/auth/v1/callback`
2. Supabase dashboard → **Authentication → Sign In / Providers → GitHub**: enable it and paste the Client ID and a new Client Secret.
3. Supabase dashboard → **Authentication → URL Configuration**:
   - Site URL: `https://forklabs.vercel.app`
   - Redirect URLs: `https://forklabs.vercel.app/**` and `http://localhost:3000/**`

## Build order

Following SPEC §9. Done: 1 skeleton + sign-in, 2 pipeline, 3 onboarding, 4 Use feed, 5 health, 6 issue scoring + Contribute feed, 7 learning + nightly schedule. Next: 8 polish. Live at https://forklabs.vercel.app; the pipeline runs nightly at 03:23 UTC.
