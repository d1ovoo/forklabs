-- forklabs: feed preferences from first user feedback (docs/SPEC.md §6.5)
--   * content language of each repo (README/description), English-only feeds by default
--   * platform (don't recommend macOS-only tools to Windows users)
--   * discovery: how strongly very popular repos are pushed down
--   * Early project = young AND small (a 46k-star repo isn't "early")

alter table public.repos add column content_lang text;  -- 'en' | 'zh' | 'ja' | 'ko' | 'ru' | 'other'; null = unknown
comment on column public.repos.content_lang is 'Main language of README/description (script + stopword heuristic). Null = unknown.';

alter table public.profiles
  add column content_langs text[] not null default '{en}',
  add column platforms     text[],                               -- null = detect from the browser
  add column discovery     text not null default 'balanced' check (discovery in ('popular', 'balanced', 'niche'));
grant update (content_langs, platforms, discovery) on public.profiles to authenticated;

-- Backfill until the pipeline re-reads READMEs: guess from the description's script.
update public.repos set content_lang = case
  when description ~ '[ぁ-ゟ゠-ヿ]' then 'ja'
  when description ~ '[가-힯]' then 'ko'
  when description ~ '[一-鿿]' then 'zh'
  when description ~ '[А-яЁё]' then 'ru'
  when description is null or description = '' then null
  else 'en' end;

update public.repos set is_early = created_at > now() - interval '120 days' and stars < 1000;

-- Search functions gain a language filter (unknown language is allowed through).
drop function public.match_repos(extensions.vector, int, bigint[]);
create function public.match_repos(query extensions.vector(384), match_count int, exclude bigint[] default '{}', content_langs text[] default null)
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
    and (content_langs is null or r.content_lang is null or r.content_lang = any(content_langs))
  order by r.embedding operator(extensions.<=>) query
  limit least(match_count, 200);
$$;
revoke execute on function public.match_repos(extensions.vector, int, bigint[], text[]) from public, anon;
grant execute on function public.match_repos(extensions.vector, int, bigint[], text[]) to authenticated;

drop function public.feed_candidates(extensions.vector, int, bigint[]);
create function public.feed_candidates(query extensions.vector(384), match_count int, exclude bigint[] default '{}', content_langs text[] default null)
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
    and (content_langs is null or r.content_lang is null or r.content_lang = any(content_langs))
  order by case when query is null then 0 else r.embedding operator(extensions.<=>) query end,
           r.pool_priority desc
  limit least(match_count, 300);
$$;
revoke execute on function public.feed_candidates(extensions.vector, int, bigint[], text[]) from public, anon;
grant execute on function public.feed_candidates(extensions.vector, int, bigint[], text[]) to authenticated;

-- Everyone's cached feed was built without these filters.
delete from public.feed_cache;
