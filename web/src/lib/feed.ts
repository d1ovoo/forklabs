import "server-only";
import {
  FEED_CACHE_SIZE,
  FEED_PAGE_SIZE,
  HEALTH_PRIOR,
  INACTIVE_DISLIKE_THRESHOLD,
  MMR_DIVERSIFY_TOP,
  STRETCH_SKILL_THRESHOLD,
  TOPIC_CHIPS,
  TOPIC_MATCH_COSINE,
  contributeScore,
  cosine,
  freshnessScore,
  fromPgVector,
  interestScore,
  languageDislikeFactor,
  levelForIssue,
  mmr,
  platformHint,
  platformFromUserAgent,
  popularityPenalty,
  qualityScore,
  rankIssue,
  skillMatch,
  useModeScore,
  whyLine,
  withShowHn,
  type Discovery,
  type Mode,
  type Platform,
  type SkillLevel,
} from "@forklabs/core";
import type { createClient } from "@/lib/supabase/server";

/** Feed preferences (Settings). platforms null = use the browser's OS. */
export type FeedPrefs = { contentLangs: string[]; platforms: Platform[] | null; discovery: Discovery };

/** The profile's opening view and feed preferences; null before onboarding. */
export async function loadProfilePrefs(supabase: Supabase, userId: string, userAgent: string | null): Promise<{ mode: Mode; prefs: FeedPrefs } | null> {
  const { data: profile } = await supabase.from("profiles").select("mode, content_langs, platforms, discovery").eq("id", userId).maybeSingle();
  if (!profile?.mode) return null;
  const browserOs = platformFromUserAgent(userAgent);
  return {
    mode: profile.mode as Mode,
    prefs: {
      contentLangs: (profile.content_langs as string[] | null) ?? ["en"],
      platforms: (profile.platforms as Platform[] | null) ?? (browserOs ? [browserOs] : null),
      discovery: ((profile.discovery as Discovery | null) ?? "balanced") as Discovery,
    },
  };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type FeedIssue = { number: number; title: string; url: string; summary: string | null; knowledge: number };

export type FeedItem = {
  id: number;
  kind: "use" | "contribute";
  fullName: string;
  description: string | null;
  language: string | null;
  stars: number;
  topics: string[];
  isEarly: boolean;
  pushedAt: string | null;
  why: string;
  /** "replies in ~2d", when there are enough outside issues/PRs to say. */
  reply?: string | null;
  /** Contribute: the user writes little of this repo's language (SPEC §6.2). */
  stretch?: boolean;
  /** Contribute: the best issues at the user's level. */
  issues?: FeedIssue[];
  /** The repo was posted as a Show HN. */
  showHn?: { id: number; points: number } | null;
};

/** One ranked entry as cached in feed_cache.items: ids and filter fields only, to keep rows tiny. */
type Ranked = { id: number; l: string | null; t: string[]; s?: 1; i?: number[] };

export type FeedFilters = { langs: string[]; topics: string[] };
export type FilterOptions = { langs: [string, number][]; topics: [string, number][] };
export type FeedPage = { items: FeedItem[]; cursor: number | null; options: FilterOptions; total: number };

/** The ranking regenerates after this long, or as soon as the user's interests change. */
const FEED_TTL_MS = 20 * 60 * 60 * 1000;
const SHOWN_MEMORY = 3000;
/** Stretch cards show "occasionally": at most this many per 20 cards. */
const STRETCH_PER_20 = 3;
const ISSUES_PER_CARD = 3;
const MAX_TOPIC_OPTIONS = 8;

type Candidate = {
  id: number;
  full_name: string;
  description: string | null;
  primary_lang: string | null;
  langs: Record<string, number> | null;
  topics: string[];
  stars: number;
  star_velocity_30d: number | null;
  pushed_at: string | null;
  is_early: boolean;
  readme_chars: number | null;
  embedding: number[];
};

type Ctx = {
  supabase: Supabase;
  userId: string;
  githubLogin: string | null;
  prefs: FeedPrefs;
  vec: number[] | null;
  chipIds: string[];
  /** Learned from "why not" answers (SPEC §6.6). */
  langDislikes: Record<string, number>;
  hideInactive: boolean;
  exclude: number[];
  now: Date;
};

/**
 * One page of the endless feed for a view (SPEC §6.5). The day's ranking is computed once and
 * cached as ids; pages are cut from it from `cursor` on, skipping repos the user already acted on
 * and anything outside the filters. Delivered cards are remembered so tomorrow's ranking skips them.
 * Use: 0.6·interest + 0.25·quality + 0.15·freshness. Contribute: interest^0.7 · skill · health · best issue.
 */
export async function getFeedPage(
  supabase: Supabase,
  userId: string,
  githubLogin: string | null,
  mode: Mode,
  prefs: FeedPrefs,
  cursor = 0,
  filters: FeedFilters = { langs: [], topics: [] },
): Promise<FeedPage> {
  const [{ data: interests }, { data: cache }, { data: feedback }] = await Promise.all([
    supabase.from("user_interests").select("interest_vec, chips, updated_at, lang_dislikes, inactive_dislikes").eq("user_id", userId).maybeSingle(),
    supabase.from("feed_cache").select("items, shown_ids, generated_at").eq("user_id", userId).eq("mode", mode).maybeSingle(),
    supabase.from("feedback").select("repo_id").eq("user_id", userId),
  ]);
  const acted = new Set((feedback ?? []).map((f) => Number(f.repo_id)));
  const shown: number[] = ((cache?.shown_ids as number[] | undefined) ?? []).map(Number);
  const ctx: Ctx = {
    supabase,
    userId,
    githubLogin,
    prefs,
    vec: fromPgVector(interests?.interest_vec ?? null),
    chipIds: (interests?.chips as string[] | undefined) ?? [],
    langDislikes: (interests?.lang_dislikes as Record<string, number> | undefined) ?? {},
    hideInactive: Number(interests?.inactive_dislikes ?? 0) >= INACTIVE_DISLIKE_THRESHOLD,
    exclude: [...new Set([...acted, ...shown])],
    now: new Date(),
  };

  const cached = cache?.items as Ranked[] | undefined;
  const fresh =
    cache &&
    Array.isArray(cached) &&
    (cached.length === 0 || (typeof cached[0]?.id === "number" && "t" in cached[0])) && // older caches held whole cards
    Date.now() - new Date(cache.generated_at).getTime() < FEED_TTL_MS &&
    (!interests?.updated_at || new Date(cache.generated_at) >= new Date(interests.updated_at));

  let ranked: Ranked[];
  if (fresh) ranked = cached!;
  else {
    ranked = mode === "use" ? await rankUse(ctx) : await rankContribute(ctx);
    await supabase
      .from("feed_cache")
      .upsert({ user_id: userId, mode, items: ranked, shown_ids: shown.slice(-SHOWN_MEMORY), generated_at: ctx.now.toISOString() }, { onConflict: "user_id,mode" });
  }

  const open = ranked.filter((r) => !acted.has(r.id));
  const options = filterOptions(open);

  // Cut the page.
  const langs = new Set(filters.langs);
  const topics = new Set(filters.topics);
  const matches = (r: Ranked) => (!langs.size || (!!r.l && langs.has(r.l))) && (!topics.size || r.t.some((t) => topics.has(t)));
  const page: Ranked[] = [];
  let k = Math.max(0, cursor);
  for (; k < ranked.length && page.length < FEED_PAGE_SIZE; k++) {
    const r = ranked[k]!;
    if (!acted.has(r.id) && matches(r)) page.push(r);
  }
  const items = await hydrate(ctx, page, mode);

  if (page.length) {
    const seen = new Set(shown);
    const next = [...shown, ...page.map((r) => r.id).filter((id) => !seen.has(id))].slice(-SHOWN_MEMORY);
    await supabase.from("feed_cache").update({ shown_ids: next }).eq("user_id", userId).eq("mode", mode);
  }
  // total follows the filters, so "3 of 12" counts what the user can actually reach.
  return { items, cursor: k < ranked.length ? k : null, options, total: open.filter(matches).length };
}

/** Languages and shared topics across the day's ranking, most common first. */
function filterOptions(list: Ranked[]): FilterOptions {
  const tally = (values: string[]) => {
    const n = new Map<string, number>();
    for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]);
  };
  return {
    langs: tally(list.flatMap((r) => (r.l ? [r.l] : []))),
    topics: tally(list.flatMap((r) => r.t))
      .filter(([, c]) => c > 1)
      .slice(0, MAX_TOPIC_OPTIONS),
  };
}

/** Nearest pool repos to the interest vector, minus the user's own and other-platform apps. */
async function candidates(ctx: Ctx): Promise<Candidate[]> {
  const { data: rows, error } = await ctx.supabase.rpc("feed_candidates", {
    query: ctx.vec ? `[${ctx.vec.join(",")}]` : null,
    match_count: FEED_CACHE_SIZE,
    exclude: ctx.exclude,
    content_langs: ctx.prefs.contentLangs.length ? ctx.prefs.contentLangs : null,
  });
  if (error) throw new Error(`feed candidates: ${error.message}`);
  const own = ctx.githubLogin ? `${ctx.githubLogin.toLowerCase()}/` : null;
  return ((rows ?? []) as (Omit<Candidate, "embedding"> & { embedding: string })[])
    .map((r) => ({ ...r, embedding: fromPgVector(r.embedding) ?? [] }))
    .filter((r) => !own || !r.full_name.toLowerCase().startsWith(own))
    .filter((r) => !ctx.hideInactive || (r.pushed_at !== null && ctx.now.getTime() - new Date(r.pushed_at).getTime() < 30 * 86_400_000))
    .filter((r) => {
      if (!ctx.prefs.platforms) return true;
      const only = platformHint({ description: r.description, topics: r.topics });
      return !only || ctx.prefs.platforms.includes(only);
    });
}

/** Show HN posts for these repos, best-received first: repo id → post. */
async function showHnFor(supabase: Supabase, ids: number[]) {
  if (!ids.length) return new Map<number, { id: number; points: number }>();
  const { data } = await supabase.from("show_hn").select("hn_id, repo_id, points").in("repo_id", ids).order("points", { ascending: false });
  const out = new Map<number, { id: number; points: number }>();
  for (const r of data ?? []) if (!out.has(Number(r.repo_id))) out.set(Number(r.repo_id), { id: Number(r.hn_id), points: Number(r.points) });
  return out;
}

const interestOf = (ctx: Ctx, r: Candidate) => (ctx.vec ? interestScore(cosine(ctx.vec, r.embedding)) : 0.5);

function pick<T extends Candidate & { score: number }>(scored: T[]): T[] {
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  const head = mmr(sorted.slice(0, MMR_DIVERSIFY_TOP * 3), (r) => r.score, Math.min(MMR_DIVERSIFY_TOP, sorted.length));
  return [...head, ...sorted.filter((r) => !head.includes(r))];
}

const toRanked = (r: Candidate): Ranked => ({ id: r.id, l: r.primary_lang, t: r.topics.slice(0, 4) });

async function rankUse(ctx: Ctx): Promise<Ranked[]> {
  const pool = await candidates(ctx);
  const hn = await showHnFor(ctx.supabase, pool.map((r) => r.id));
  const scored = pool.map((r) => ({
    ...r,
    score: withShowHn(
      useModeScore({
        interest: interestOf(ctx, r),
        quality: qualityScore({ velocity30d: r.star_velocity_30d, readmeChars: r.readme_chars }),
        freshness: freshnessScore(r.pushed_at ? new Date(r.pushed_at) : null, ctx.now),
      }) *
        languageDislikeFactor(r.primary_lang, ctx.langDislikes) -
        popularityPenalty(r.stars, ctx.prefs.discovery),
      "use",
      hn.has(r.id),
    ),
  }));
  return pick(scored).map(toRanked);
}

async function rankContribute(ctx: Ctx): Promise<Ranked[]> {
  const pool = await candidates(ctx);
  const ids = pool.map((r) => r.id);
  const [{ data: issueRows }, { data: healthRows }, skills, hn] = await Promise.all([
    ctx.supabase
      .from("issues")
      .select("id, repo_id, skills, knowledge_needed, issue_score")
      .in("repo_id", ids)
      .eq("is_actionable", true)
      .not("issue_score", "is", null),
    ctx.supabase.from("repo_health").select("repo_id, health_score").in("repo_id", ids),
    userSkills(ctx),
    showHnFor(ctx.supabase, ids),
  ]);
  const health = new Map((healthRows ?? []).map((h) => [Number(h.repo_id), Number(h.health_score)]));
  const issuesByRepo = new Map<number, NonNullable<typeof issueRows>>();
  for (const i of issueRows ?? []) issuesByRepo.set(Number(i.repo_id), [...(issuesByRepo.get(Number(i.repo_id)) ?? []), i]);

  const scored = [];
  for (const r of pool) {
    // Only issues at or below the user's level in that skill (SPEC §6.4).
    const visible = (issuesByRepo.get(r.id) ?? [])
      .map((i) => {
        const level = levelForIssue((i.skills as string[]) ?? [], r.primary_lang, skills.levels);
        return { id: Number(i.id), rank: rankIssue(Number(i.issue_score), Number(i.knowledge_needed), level) };
      })
      .filter((x): x is { id: number; rank: number } => x.rank !== null)
      .sort((a, b) => b.rank - a.rank);
    if (!visible.length) continue;
    const skill = skillMatch(r.langs, r.primary_lang, skills.kinds);
    const score = withShowHn(
      contributeScore({
        interest: interestOf(ctx, r),
        skill,
        health: health.get(r.id) ?? HEALTH_PRIOR,
        bestIssue: Math.min(1, visible[0]!.rank),
      }) *
        (1 - popularityPenalty(r.stars, ctx.prefs.discovery)) *
        languageDislikeFactor(r.primary_lang, ctx.langDislikes),
      "contribute",
      hn.has(r.id),
    );
    scored.push({ ...r, score, stretch: skill < STRETCH_SKILL_THRESHOLD, issueIds: visible.slice(0, ISSUES_PER_CARD).map((v) => v.id) });
  }

  // Stretch cards only now and then: at most STRETCH_PER_20 in any run of 20; the rest wait at the back.
  const out: Ranked[] = [];
  const later: Ranked[] = [];
  for (const r of pick(scored)) {
    const entry: Ranked = { ...toRanked(r), i: r.issueIds, ...(r.stretch ? { s: 1 as const } : {}) };
    const recent = out.slice(-19).filter((x) => x.s).length;
    if (r.stretch && recent >= STRETCH_PER_20) later.push(entry);
    else out.push(entry);
  }
  return [...out, ...later];
}

async function userSkills(ctx: Ctx) {
  const [{ data: levels }, { data: stack }] = await Promise.all([
    ctx.supabase.from("user_skill_levels").select("skill, level, kind").eq("user_id", ctx.userId),
    ctx.supabase.from("user_skills").select("detected_stack").eq("user_id", ctx.userId).maybeSingle(),
  ]);
  const kinds = new Map<string, "confirmed" | "learning">();
  const lv = new Map<string, SkillLevel>();
  for (const l of levels ?? []) {
    kinds.set(String(l.skill).toLowerCase(), l.kind as "confirmed" | "learning");
    lv.set(String(l.skill).toLowerCase(), (l.kind === "learning" ? 1 : l.level) as SkillLevel);
  }
  // Skipped the skills step: detected languages count, at Learning (never over-promise).
  if (!kinds.size) for (const k of Object.keys((stack?.detected_stack as Record<string, number> | undefined) ?? {})) {
    kinds.set(k.toLowerCase(), "confirmed");
    lv.set(k.toLowerCase(), 1);
  }
  return { kinds, levels: lv };
}

/** Turn a page of ranked ids into full cards: repo fields, issues, reason line, reply chip, Show HN. */
async function hydrate(ctx: Ctx, page: Ranked[], kind: Mode): Promise<FeedItem[]> {
  if (!page.length) return [];
  const ids = page.map((r) => r.id);
  const issueIds = page.flatMap((r) => r.i ?? []);
  const [{ data: repos }, { data: issues }, { data: health }, hn, reasons] = await Promise.all([
    ctx.supabase
      .from("repos")
      .select("id, full_name, description, primary_lang, topics, stars, star_velocity_30d, pushed_at, is_early, embedding")
      .in("id", ids),
    issueIds.length
      ? ctx.supabase.from("issues").select("id, number, title, url, summary, knowledge_needed").in("id", issueIds)
      : Promise.resolve({ data: [] as { id: number; number: number; title: string; url: string; summary: string | null; knowledge_needed: number }[] }),
    ctx.supabase.from("repo_health").select("repo_id, maintainer_response_h, n_outside").in("repo_id", ids),
    showHnFor(ctx.supabase, ids),
    reasonContext(ctx.supabase, ctx.userId, ctx.chipIds),
  ]);
  const repoOf = new Map((repos ?? []).map((r) => [Number(r.id), r]));
  const issueOf = new Map((issues ?? []).map((i) => [Number(i.id), i]));
  const replyOf = new Map((health ?? []).map((h) => [Number(h.repo_id), replyLabel(h.maintainer_response_h as number | null, h.n_outside as number)]));

  const out: FeedItem[] = [];
  for (const p of page) {
    const r = repoOf.get(p.id);
    if (!r) continue; // left the pool since the ranking was made
    const embedding = fromPgVector(r.embedding as string | null) ?? [];
    let topic: string | null = null;
    let best = TOPIC_MATCH_COSINE;
    for (const c of reasons.chips) {
      const sim = cosine(c.embedding, embedding);
      if (sim >= best) {
        best = sim;
        topic = c.label;
      }
    }
    const lang = r.primary_lang as string | null;
    out.push({
      id: p.id,
      kind,
      fullName: r.full_name as string,
      description: r.description as string | null,
      language: lang,
      stars: Number(r.stars),
      topics: ((r.topics as string[]) ?? []).slice(0, 4),
      isEarly: !!r.is_early,
      pushedAt: r.pushed_at as string | null,
      reply: replyOf.get(p.id) ?? null,
      showHn: hn.get(p.id) ?? null,
      why: whyLine({
        topic,
        tasteMatch: !!ctx.vec,
        language: lang,
        writesLanguage: !!lang && reasons.languages.has(lang.toLowerCase()),
        pushedAt: r.pushed_at ? new Date(r.pushed_at as string) : null,
        velocity30d: r.star_velocity_30d as number | null,
        now: ctx.now,
      }),
      ...(kind === "contribute"
        ? {
            stretch: !!p.s,
            issues: (p.i ?? [])
              .map((id) => issueOf.get(id))
              .filter((i): i is NonNullable<typeof i> => !!i)
              .map((i) => ({ number: Number(i.number), title: String(i.title), url: String(i.url), summary: i.summary ?? null, knowledge: Number(i.knowledge_needed) })),
          }
        : {}),
    });
  }
  // A contribute card whose issues all closed since the ranking has nothing to offer.
  return kind === "contribute" ? out.filter((it) => it.issues && it.issues.length > 0) : out;
}

/** Only say how fast maintainers reply when there's enough evidence (SPEC §6.3: thin data is unknown, not bad). */
function replyLabel(hours: number | null, nOutside: number): string | null {
  if (hours === null || nOutside < 5) return null;
  if (hours < 1) return "replies within an hour";
  if (hours < 24) return `replies in ~${Math.round(hours)}h`;
  if (hours >= 336) return "slow to reply";
  return `replies in ~${Math.round(hours / 24)}d`;
}

async function reasonContext(supabase: Supabase, userId: string, chipIds: string[]) {
  const [{ data: chips }, { data: levels }, { data: skills }] = await Promise.all([
    chipIds.length ? supabase.from("topic_chips").select("id, label, embedding").in("id", chipIds) : Promise.resolve({ data: [] }),
    supabase.from("user_skill_levels").select("skill, kind").eq("user_id", userId),
    supabase.from("user_skills").select("detected_stack").eq("user_id", userId).maybeSingle(),
  ]);
  const languages = new Set<string>([
    ...(levels ?? []).filter((l) => l.kind === "confirmed").map((l) => String(l.skill).toLowerCase()),
    ...Object.keys((skills?.detected_stack as Record<string, number> | undefined) ?? {}).map((l) => l.toLowerCase()),
  ]);
  return {
    chips: (chips ?? [])
      .map((c) => ({ label: TOPIC_CHIPS.find((t) => t.id === c.id)?.label ?? String(c.label), embedding: fromPgVector(c.embedding) }))
      .filter((c): c is { label: string; embedding: number[] } => !!c.embedding),
    languages,
  };
}

/** Repos the user saved, newest first. */
export async function getSaved(supabase: Supabase, userId: string): Promise<FeedItem[]> {
  const { data: fb } = await supabase
    .from("feedback")
    .select("repo_id, created_at")
    .eq("user_id", userId)
    .eq("action", "save")
    .order("created_at", { ascending: false })
    .limit(100);
  const ids = (fb ?? []).map((f) => Number(f.repo_id));
  if (!ids.length) return [];
  const [{ data: repos }, hn] = await Promise.all([
    supabase.from("repos").select("id, full_name, description, primary_lang, stars, topics, is_early, pushed_at").in("id", ids),
    showHnFor(supabase, ids),
  ]);
  const byId = new Map((repos ?? []).map((r) => [Number(r.id), r]));
  return ids
    .map((id) => byId.get(id))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map((r) => ({
      id: Number(r.id),
      kind: "use" as const,
      fullName: r.full_name,
      description: r.description,
      language: r.primary_lang,
      stars: r.stars,
      topics: (r.topics as string[]).slice(0, 4),
      isEarly: r.is_early,
      pushedAt: r.pushed_at,
      why: "",
      showHn: hn.get(Number(r.id)) ?? null,
    }));
}
