-- forklabs: candidate pool + pipeline run log (docs/SPEC.md §5, §7)
-- Written only by the nightly pipeline (service role, bypasses RLS).
-- Signed-in users may read the pool; nobody else can.

create extension if not exists vector with schema extensions;

create table public.repos (
  id                bigint primary key,          -- GitHub databaseId
  node_id           text not null unique,        -- GraphQL global id, used for batched lookups
  full_name         text not null,
  description       text,
  homepage          text,
  primary_lang      text,
  langs             jsonb,                       -- {"TypeScript": 0.81, ...} byte shares, top 10
  topics            text[] not null default '{}',
  license           text,                        -- SPDX id
  owner_type        text,                        -- 'User' | 'Organization'
  stars             integer not null,
  -- Nightly star-count snapshots (GitHub no longer exposes when each star happened).
  -- Parallel arrays, oldest first, at most ~31 entries.
  star_days         date[] not null default '{}',
  star_counts       integer[] not null default '{}',
  star_velocity_30d real,                        -- stars gained per 30 days; null = not enough history
  push_days_30d     smallint not null,           -- distinct days with non-bot commits on the default branch
  commits_30d       integer not null default 0,
  size_kb           integer,
  created_at        timestamptz not null,
  pushed_at         timestamptz,
  is_early          boolean not null default false,
  pool_door         text not null check (pool_door in ('popular', 'small_alive')),
  pool_priority     real not null,
  review_flag       text,                        -- 'unclear': patterns couldn't decide; LLM check lands in step 6
  readme_path       text,
  readme_hash       text,                        -- git blob oid of the README
  readme_bytes      integer,
  readme_chars      integer,                     -- length after cleaning
  embedding         extensions.vector(384),      -- gte-small, mean-pooled, L2-normalised
  embedded_at       timestamptz,
  verified_at       timestamptz not null,
  first_seen_at     timestamptz not null default now()
);

comment on table public.repos is 'Candidate pool (SPEC §5): popular or small-and-alive repos, capped. Written by the pipeline only.';

create index repos_embedding_hnsw on public.repos using hnsw (embedding extensions.vector_cosine_ops);
create index repos_pool_priority on public.repos (pool_priority);
create index repos_verified_at on public.repos (verified_at);
create index repos_primary_lang on public.repos (primary_lang);

alter table public.repos enable row level security;

create policy "repos: signed-in users can read"
  on public.repos for select
  to authenticated
  using (true);

revoke insert, update, delete on public.repos from anon, authenticated;

-- One row per pipeline run: what it covered and what it did.
create table public.pipeline_runs (
  id              bigint generated always as identity primary key,
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  status          text not null default 'running' check (status in ('running', 'ok', 'failed')),
  discover_from   timestamptz,
  discover_until  timestamptz,
  stats           jsonb not null default '{}',
  error           text
);

comment on table public.pipeline_runs is 'Nightly pipeline log. Service role only.';

alter table public.pipeline_runs enable row level security;
revoke all on public.pipeline_runs from anon, authenticated;
