-- forklabs: Use and Contribute are separate views you switch between; no mixed "both" mode.
-- profiles.mode now only says which view opens first.
update public.profiles set mode = 'use' where mode = 'both';
alter table public.profiles drop constraint profiles_mode_check;
alter table public.profiles add constraint profiles_mode_check check (mode in ('use', 'contribute'));
comment on column public.profiles.mode is 'Which feed view opens first (use | contribute). Null until onboarding.';

delete from public.feed_cache where mode = 'both';
alter table public.feed_cache drop constraint feed_cache_mode_check;
alter table public.feed_cache add constraint feed_cache_mode_check check (mode in ('use', 'contribute'));
