import "server-only";
import {
  CARDS_PER_DAY,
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
  popularityPenalty,
  qualityScore,
  rankIssue,
  skillMatch,
  useModeScore,
  whyLine,
  type Discovery,
  type Mode,
  type Platform,
  type SkillLevel,
} from "@forklabs/core";
import type { createClient } from "@/lib/supabase/server";

/** Feed preferences (Settings). platforms null = use the browser's OS. */
export type FeedPrefs = { contentLangs: string[]; platforms: Platform[] | null; discovery: Discovery };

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
};

/** Feed regenerates after this long, or as soon as the user's interests change. */
const FEED_TTL_MS = 20 * 60 * 60 * 1000;
const CANDIDATES = 200;
const SHOWN_MEMORY = 2000;
/** Stretch cards show "occasionally": at most this many a day. */
const MAX_STRETCH = 3;
const ISSUES_PER_CARD = 3;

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
 * Today's feed for a mode (SPEC §6.5), cached per day in feed_cache so the cards stay put.
 * Use: 0.6·interest + 0.25·quality + 0.15·freshness. Contribute: interest^0.7 · skill · health · best issue.
 * Both: half of each, interleaved and labelled. Saved/dismissed repos and already-shown ones never return.
 */
export async function getFeed(
  supabase: Supabase,
  userId: string,
  githubLogin: string | null,
  mode: Mode,
  prefs: FeedPrefs,
): Promise<FeedItem[]> {
  const [{ data: interests }, { data: cache }, { data: feedback }] = await Promise.all([
    supabase.from("user_interests").select("interest_vec, chips, updated_at, lang_dislikes, inactive_dislikes").eq("user_id", userId).maybeSingle(),
    supabase.from("feed_cache").select("items, shown_ids, generated_at").eq("user_id", userId).eq("mode", mode).maybeSingle(),
    supabase.from("feedback").select("repo_id").eq("user_id", userId),
  ]);
  const acted = new Set((feedback ?? []).map((f) => Number(f.repo_id)));

  const fresh =
    cache &&
    Date.now() - new Date(cache.generated_at).getTime() < FEED_TTL_MS &&
    (!interests?.updated_at || new Date(cache.generated_at) >= new Date(interests.updated_at));
  if (fresh) return (cache.items as FeedItem[]).filter((it) => !acted.has(it.id));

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

  let items: FeedItem[];
  if (mode === "use") items = await buildUse(ctx, CARDS_PER_DAY);
  else if (mode === "contribute") items = await buildContribute(ctx, CARDS_PER_DAY);
  else {
    const half = Math.ceil(CARDS_PER_DAY / 2);
    const contribute = await buildContribute(ctx, half);
    const use = await buildUse({ ...ctx, exclude: [...ctx.exclude, ...contribute.map((c) => c.id)] }, CARDS_PER_DAY - contribute.length);
    items = [];
    for (let k = 0; items.length < CARDS_PER_DAY && (k < use.length || k < contribute.length); k++) {
      if (contribute[k]) items.push(contribute[k]!);
      if (use[k]) items.push(use[k]!);
    }
  }

  await supabase.from("feed_cache").upsert(
    {
      user_id: userId,
      mode,
      items,
      shown_ids: [...shown, ...items.map((i) => i.id)].slice(-SHOWN_MEMORY),
      generated_at: ctx.now.toISOString(),
    },
    { onConflict: "user_id,mode" },
  );
  return items;
}

/** Nearest pool repos to the interest vector, minus the user's own and other-platform apps. */
async function candidates(ctx: Ctx): Promise<Candidate[]> {
  const { data: rows, error } = await ctx.supabase.rpc("feed_candidates", {
    query: ctx.vec ? `[${ctx.vec.join(",")}]` : null,
    match_count: CANDIDATES,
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

const interestOf = (ctx: Ctx, r: Candidate) => (ctx.vec ? interestScore(cosine(ctx.vec, r.embedding)) : 0.5);

function pick<T extends Candidate & { score: number }>(scored: T[], n: number): T[] {
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  const head = mmr(sorted.slice(0, MMR_DIVERSIFY_TOP * 3), (r) => r.score, Math.min(MMR_DIVERSIFY_TOP, n));
  return [...head, ...sorted.filter((r) => !head.includes(r))].slice(0, n);
}

async function buildUse(ctx: Ctx, n: number): Promise<FeedItem[]> {
  if (n <= 0) return [];
  const scored = (await candidates(ctx)).map((r) => ({
    ...r,
    score:
      useModeScore({
        interest: interestOf(ctx, r),
        quality: qualityScore({ velocity30d: r.star_velocity_30d, readmeChars: r.readme_chars }),
        freshness: freshnessScore(r.pushed_at ? new Date(r.pushed_at) : null, ctx.now),
      }) * languageDislikeFactor(r.primary_lang, ctx.langDislikes) - popularityPenalty(r.stars, ctx.prefs.discovery),
  }));
  return decorate(ctx, pick(scored, n), "use");
}

async function buildContribute(ctx: Ctx, n: number): Promise<FeedItem[]> {
  if (n <= 0) return [];
  const pool = await candidates(ctx);
  const ids = pool.map((r) => r.id);
  const [{ data: issueRows }, { data: healthRows }, skills] = await Promise.all([
    ctx.supabase
      .from("issues")
      .select("repo_id, number, title, url, summary, skills, knowledge_needed, issue_score")
      .in("repo_id", ids)
      .eq("is_actionable", true)
      .not("issue_score", "is", null),
    ctx.supabase.from("repo_health").select("repo_id, health_score").in("repo_id", ids),
    userSkills(ctx),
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
        return { i, rank: rankIssue(Number(i.issue_score), Number(i.knowledge_needed), level) };
      })
      .filter((x): x is { i: (typeof x)["i"]; rank: number } => x.rank !== null)
      .sort((a, b) => b.rank - a.rank);
    if (!visible.length) continue;
    const skill = skillMatch(r.langs, r.primary_lang, skills.kinds);
    const score =
      contributeScore({
        interest: interestOf(ctx, r),
        skill,
        health: health.get(r.id) ?? HEALTH_PRIOR,
        bestIssue: Math.min(1, visible[0]!.rank),
      }) *
      (1 - popularityPenalty(r.stars, ctx.prefs.discovery)) *
      languageDislikeFactor(r.primary_lang, ctx.langDislikes);
    scored.push({
      ...r,
      score,
      stretch: skill < STRETCH_SKILL_THRESHOLD,
      issues: visible.slice(0, ISSUES_PER_CARD).map(({ i }) => ({
        number: Number(i.number),
        title: String(i.title),
        url: String(i.url),
        summary: (i.summary as string | null) ?? null,
        knowledge: Number(i.knowledge_needed),
      })),
    });
  }

  // Stretch cards only now and then.
  const picked = pick(scored, scored.length);
  const out: typeof picked = [];
  let stretch = 0;
  for (const r of picked) {
    if (out.length >= n) break;
    if (r.stretch && stretch >= MAX_STRETCH) continue;
    if (r.stretch) stretch++;
    out.push(r);
  }
  const items = await decorate(ctx, out, "contribute");
  return items.map((it, k) => ({ ...it, stretch: out[k]!.stretch, issues: out[k]!.issues }));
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

/** Reason line, reply chip and display fields. */
async function decorate(ctx: Ctx, picked: Candidate[], kind: "use" | "contribute"): Promise<FeedItem[]> {
  if (!picked.length) return [];
  const [reasons, { data: health }] = await Promise.all([
    reasonContext(ctx.supabase, ctx.userId, ctx.chipIds),
    ctx.supabase.from("repo_health").select("repo_id, maintainer_response_h, n_outside").in("repo_id", picked.map((r) => r.id)),
  ]);
  const replyOf = new Map((health ?? []).map((h) => [Number(h.repo_id), replyLabel(h.maintainer_response_h as number | null, h.n_outside as number)]));
  return picked.map((r) => {
    let topic: string | null = null;
    let best = TOPIC_MATCH_COSINE;
    for (const c of reasons.chips) {
      const sim = cosine(c.embedding, r.embedding);
      if (sim >= best) {
        best = sim;
        topic = c.label;
      }
    }
    return {
      id: r.id,
      kind,
      fullName: r.full_name,
      description: r.description,
      language: r.primary_lang,
      stars: r.stars,
      topics: r.topics.slice(0, 4),
      isEarly: r.is_early,
      pushedAt: r.pushed_at,
      reply: replyOf.get(r.id) ?? null,
      why: whyLine({
        topic,
        tasteMatch: !!ctx.vec,
        language: r.primary_lang,
        writesLanguage: !!r.primary_lang && reasons.languages.has(r.primary_lang.toLowerCase()),
        pushedAt: r.pushed_at ? new Date(r.pushed_at) : null,
        velocity30d: r.star_velocity_30d,
        now: ctx.now,
      }),
    };
  });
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
  const { data: repos } = await supabase
    .from("repos")
    .select("id, full_name, description, primary_lang, stars, topics, is_early, pushed_at")
    .in("id", ids);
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
    }));
}
