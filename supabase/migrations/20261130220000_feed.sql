-- forklabs: Use-mode feed (docs/SPEC.md §6.5, §6.6, §7)

-- What users did with a card. issue_id is for Contribute mode later.
create table public.feedback (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  repo_id    bigint not null,
  issue_id   bigint,
  action     text not null check (action in ('save', 'dismiss', 'contributed')),
  reason     text check (reason in ('topic', 'language', 'too_hard', 'inactive')),
  created_at timestamptz not null default now()
);
create unique index feedback_one_per_card on public.feedback (user_id, repo_id, coalesce(issue_id, 0));
create index feedback_user on public.feedback (user_id, created_at desc);

-- Today's feed per user and mode, so a page load is a SELECT and the 20 cards stay put all day.
-- shown_ids remembers everything ever shown, so tomorrow brings new repos.
create table public.feed_cache (
  user_id      uuid not null references auth.users (id) on delete cascade,
  mode         text not null check (mode in ('use', 'contribute', 'both')),
  items        jsonb not null,
  shown_ids    bigint[] not null default '{}',
  generated_at timestamptz not null default now(),
  primary key (user_id, mode)
);

do $$
declare t text;
begin
  foreach t in array array['feedback', 'feed_cache'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "%1$s: owner can read" on public.%1$I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s: owner can insert" on public.%1$I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s: owner can update" on public.%1$I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s: owner can delete" on public.%1$I for delete to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Ranking candidates: the nearest embedded pool repos to the user's interest vector, or the
-- highest pool priority when there's no vector yet. Runs as the caller (RLS applies).
create function public.feed_candidates(query extensions.vector(384), match_count int, exclude bigint[] default '{}')
returns table (
  id bigint, full_name text, description text, primary_lang text, langs jsonb, topics text[],
  stars integer, star_velocity_30d real, push_days_30d smallint, pushed_at timestamptz, created_at timestamptz,
  is_early boolean, readme_chars integer, embedding extensions.vector(384)
)
language sql stable security invoker set search_path = ''
as $$
  select r.id, r.full_name, r.description, r.primary_lang, r.langs, r.topics,
         r.stars, r.star_velocity_30d, r.push_days_30d, r.pushed_at, r.created_at,
         r.is_early, r.readme_chars, r.embedding
  from public.repos r
  where r.embedding is not null and not (r.id = any(exclude))
  order by case when query is null then 0 else r.embedding operator(extensions.<=>) query end,
           r.pool_priority desc
  limit least(match_count, 300);
$$;

revoke execute on function public.feed_candidates(extensions.vector, int, bigint[]) from public, anon;
grant execute on function public.feed_candidates(extensions.vector, int, bigint[]) to authenticated;
