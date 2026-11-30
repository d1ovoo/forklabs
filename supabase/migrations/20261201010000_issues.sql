-- forklabs: LLM-scored open issues for Contribute mode (docs/SPEC.md §6.4, §7).
-- Written by the pipeline; readable by signed-in users. An issue is re-scored only when it changes.
create table public.issues (
  id               bigint primary key,                -- GitHub databaseId
  repo_id          bigint not null references public.repos (id) on delete cascade,
  number           integer not null,
  title            text not null,
  url              text not null,
  updated_at       timestamptz not null,              -- GitHub's; a change triggers a re-score
  labels           text[] not null default '{}',
  comments         integer not null default 0,
  scope            smallint check (scope between 1 and 5),
  clarity          smallint check (clarity between 1 and 5),
  knowledge_needed smallint check (knowledge_needed between 1 and 5),
  skills           text[] not null default '{}',
  summary          text,
  is_actionable    boolean,
  issue_score      real,
  model            text,
  scored_at        timestamptz
);
create index issues_repo on public.issues (repo_id);
create index issues_scored on public.issues (repo_id, issue_score desc) where is_actionable;

alter table public.issues enable row level security;
create policy "issues: signed-in users can read" on public.issues for select to authenticated using (true);
revoke insert, update, delete on public.issues from anon, authenticated;
