-- forklabs: project health (docs/SPEC.md §6.3). Written by the pipeline; readable by signed-in users.
create table public.repo_health (
  repo_id               bigint primary key references public.repos (id) on delete cascade,
  activity              real not null,          -- 0–1: push days + merged PRs, last 30 days
  maintainer_response_h real,                   -- median hours to a maintainer's first reply to an outsider; null = no outside items
  outside_review_rate   real,                   -- share of outside PRs that got a review/comment (raw, before shrinkage)
  outside_merge_rate    real,                   -- share of finished outside PRs that were merged (raw)
  approachability       real not null,          -- 0–1: smaller codebase + complete README
  tone                  real,                   -- 0–1, LLM-rated in step 6; null until then
  n_outside             integer not null,       -- outside issues + PRs seen (last ~30 of each)
  has_contributing      boolean not null default false,
  good_first_issues     integer not null default 0,
  health_score          real not null,          -- 0–1, shrunk toward 0.5 when evidence is thin
  computed_at           timestamptz not null default now()
);
create index repo_health_computed_at on public.repo_health (computed_at);

alter table public.repo_health enable row level security;
create policy "repo_health: signed-in users can read" on public.repo_health for select to authenticated using (true);
revoke insert, update, delete on public.repo_health from anon, authenticated;
