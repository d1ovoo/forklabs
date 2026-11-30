-- forklabs: learning from feedback (docs/SPEC.md §6.6). Applied nightly by the pipeline.
alter table public.user_interests
  add column feedback_applied_at timestamptz,                  -- feedback after this hasn't reached interest_vec yet
  add column lang_dislikes       jsonb not null default '{}',   -- { "PHP": 2 }: "Wrong language" answers per language
  add column inactive_dislikes   integer not null default 0;    -- "Looks inactive" answers

-- Level suggestions the user said no to ("Lower Python to Learning?" → Not now). Never re-asked.
alter table public.user_skills
  add column dismissed_suggestions text[] not null default '{}';
