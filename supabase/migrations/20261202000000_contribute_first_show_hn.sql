-- forklabs: Contribute is the main view, and Show HN is a second discovery source.

-- 1. Contribute opens first for everyone (it is what forklabs is mainly for). Users can change it in Settings.
update public.profiles set mode = 'contribute' where mode is not null;

-- 2. Show HN posts that link to a GitHub repo (pipeline, nightly, from the free HN Algolia API).
--    repo_id is GitHub's id once the pipeline has looked the repo up; null until then or if it's gone.
create table public.show_hn (
  hn_id      bigint primary key,
  full_name  text not null,
  repo_id    bigint,
  title      text not null,
  points     integer not null default 0,
  comments   integer not null default 0,
  posted_at  timestamptz not null
);
create index show_hn_repo_id_idx on public.show_hn (repo_id) where repo_id is not null;
create index show_hn_full_name_idx on public.show_hn (lower(full_name));

alter table public.show_hn enable row level security;
-- Public HN data, same as repos: readable by signed-in users, written only by the pipeline (service key).
create policy "show_hn: signed-in users can read"
  on public.show_hn for select
  to authenticated
  using (true);

comment on table public.show_hn is 'Show HN posts linking to a GitHub repo. Feeds badge and slightly boost these repos (packages/core/scoring.ts).';
