# forkable

Recommends GitHub projects to **use**, and projects (with specific issues) you could realistically **contribute** to, in languages you write yourself. Every recommendation says why it was picked.

Design: [`docs/SPEC.md`](docs/SPEC.md). Working rules: [`CLAUDE.md`](CLAUDE.md).

## Layout

| Path | What |
|---|---|
| `web/` | Next.js 16 (App Router, Cache Components) + Tailwind 4. Deployed on Vercel Hobby. |
| `packages/core/` | Shared types, and `scoring.ts`: the one home of every scoring weight and formula. |
| `pipeline/` | Nightly Node 22 + TypeScript job (GH Archive → candidate pool → embeddings → scoring). Run by GitHub Actions. |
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
   - Homepage URL: `http://localhost:3000` (change to the Vercel URL once deployed)
   - Authorization callback URL: `https://zgpiqmtkbsaasnimrvlb.supabase.co/auth/v1/callback`
2. Supabase dashboard → **Authentication → Sign In / Providers → GitHub**: enable it and paste the Client ID and a new Client Secret.
3. Supabase dashboard → **Authentication → URL Configuration**:
   - Site URL: `http://localhost:3000` (later, the production URL)
   - Redirect URLs: `http://localhost:3000/**` and, once deployed, `https://<your-vercel-domain>/**`

## Build order

Following SPEC §9. Done: **1. skeleton + GitHub sign-in** (live at https://forkable-dovo26340-5701.vercel.app). Next: **2. pipeline v0**.
