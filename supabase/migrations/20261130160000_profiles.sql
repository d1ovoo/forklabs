-- forklabs: profiles (docs/SPEC.md §7)
-- One row per signed-in user, created by a trigger on auth.users so sign-in never
-- depends on app code running. `mode` stays null until onboarding picks one.

create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  github_login  text,
  mode          text check (mode in ('use', 'contribute', 'both')),
  created_at    timestamptz not null default now()
);

comment on table public.profiles is 'One row per user. Readable and editable only by its owner.';
comment on column public.profiles.mode is 'Feed mode (SPEC §2). Null until onboarding step 3.';

alter table public.profiles enable row level security;

create policy "profiles: owner can read"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

create policy "profiles: owner can update"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Rows are only created by the trigger below; users may change `mode` and nothing else.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (mode) on public.profiles to authenticated;

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, github_login)
  values (new.id, new.raw_user_meta_data ->> 'user_name')
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
