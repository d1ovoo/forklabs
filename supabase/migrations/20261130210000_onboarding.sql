-- forklabs: onboarding (docs/SPEC.md §3, §7)

-- Topic chips. Each has a hand-written description, embedded with gte-small so it sits in the
-- same space as READMEs. Readable by signed-in users; written by migrations / maintainers only.
create table public.topic_chips (
  id          text primary key,
  label       text not null,
  description text not null,
  sort        smallint not null,
  embedding   extensions.vector(384)
);
alter table public.topic_chips enable row level security;
create policy "topic_chips: signed-in users can read" on public.topic_chips for select to authenticated using (true);
revoke insert, update, delete on public.topic_chips from anon, authenticated;

-- What the user likes. interest_vec is computed from chips, swipes, free text and stars (SPEC §3).
create table public.user_interests (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  chips            text[] not null default '{}',
  free_text        text,
  swipes           jsonb not null default '{}',        -- { "<repo id>": true | false }
  starred_repo_ids bigint[] not null default '{}',     -- GitHub ids, read once at sign-in
  interest_vec     extensions.vector(384),
  updated_at       timestamptz not null default now()
);

-- What the user can write. detected_stack comes from their public repos at sign-in.
create table public.user_skills (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  detected_stack jsonb not null default '{}',          -- { "TypeScript": 0.62, ... } byte share, recency-weighted
  want_to_learn  text[] not null default '{}',
  confirmed      boolean not null default false,
  imported_at    timestamptz,                          -- when the GitHub import ran
  updated_at     timestamptz not null default now()
);

create table public.user_skill_levels (
  user_id    uuid not null references auth.users (id) on delete cascade,
  skill      text not null,
  level      smallint not null check (level between 1 and 3),
  kind       text not null check (kind in ('confirmed', 'learning')),
  updated_at timestamptz not null default now(),
  primary key (user_id, skill)
);

-- Owner-only access on every user table.
do $$
declare t text;
begin
  foreach t in array array['user_interests', 'user_skills', 'user_skill_levels'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "%1$s: owner can read" on public.%1$I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s: owner can insert" on public.%1$I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s: owner can update" on public.%1$I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s: owner can delete" on public.%1$I for delete to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Nearest pool repos to a query vector (cosine). Runs as the caller, so RLS still applies.
create function public.match_repos(query extensions.vector(384), match_count int, exclude bigint[] default '{}')
returns table (
  id bigint, full_name text, description text, primary_lang text, stars integer,
  topics text[], is_early boolean, embedding extensions.vector(384), similarity double precision
)
language sql stable security invoker set search_path = ''
as $$
  select r.id, r.full_name, r.description, r.primary_lang, r.stars, r.topics, r.is_early, r.embedding,
         1 - (r.embedding operator(extensions.<=>) query) as similarity
  from public.repos r
  where r.embedding is not null and not (r.id = any(exclude))
  order by r.embedding operator(extensions.<=>) query
  limit least(match_count, 200);
$$;

revoke execute on function public.match_repos(extensions.vector, int, bigint[]) from public, anon;
grant execute on function public.match_repos(extensions.vector, int, bigint[]) to authenticated;
