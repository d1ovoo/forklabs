-- forklabs: cheaper activity tracking (docs/SPEC.md §5)
--
-- Commit history is the expensive GitHub call (~0.2 s of GitHub server time per repo), so it
-- runs once when a repo enters the pool and then monthly. In between, the nightly search tells
-- us which pool members were pushed, and those days are appended here for free.

alter table public.repos
  add column push_dates date[] not null default '{}';  -- distinct push days, last 30, oldest first

comment on column public.repos.push_dates is 'Distinct days with pushes: from commit history on entry/monthly re-check, plus days the nightly search saw a push.';
comment on column public.repos.commits_30d is 'Non-bot commits in the last 30 days among the latest commits scanned (capped at the scan size).';

-- Repos checked and turned away, so they aren't re-checked every night. Pruned after a few weeks.
create table public.repo_checks (
  id          bigint primary key,      -- GitHub databaseId
  checked_at  timestamptz not null,
  outcome     text not null
);

comment on table public.repo_checks is 'Pipeline-only log of rejected repos, to skip re-checking them for a while.';

create index repo_checks_checked_at on public.repo_checks (checked_at);

alter table public.repo_checks enable row level security;
revoke all on public.repo_checks from anon, authenticated;
