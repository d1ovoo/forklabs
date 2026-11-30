import "server-only";
import {
  CARDS_PER_DAY,
  MMR_DIVERSIFY_TOP,
  TOPIC_CHIPS,
  TOPIC_MATCH_COSINE,
  cosine,
  freshnessScore,
  fromPgVector,
  interestScore,
  mmr,
  platformHint,
  popularityPenalty,
  qualityScore,
  useModeScore,
  whyLine,
} from "@forklabs/core";
import type { createClient } from "@/lib/supabase/server";
import type { Discovery, Platform } from "@forklabs/core";

/** Feed preferences (Settings). platforms null = use the browser's OS. */
export type FeedPrefs = { contentLangs: string[]; platforms: Platform[] | null; discovery: Discovery };

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type FeedItem = {
  id: number;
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
};

/** Feed regenerates after this long, or as soon as the user's interests change. */
const FEED_TTL_MS = 20 * 60 * 60 * 1000;
const CANDIDATES = 200;
const SHOWN_MEMORY = 2000;

type Candidate = {
  id: number;
  full_name: string;
  description: string | null;
  primary_lang: string | null;
  topics: string[];
  stars: number;
  star_velocity_30d: number | null;
  pushed_at: string | null;
  is_early: boolean;
  readme_chars: number | null;
  embedding: number[];
};

/**
 * Today's Use-mode feed (SPEC §6.5): nearest pool repos to the interest vector, ranked by
 * 0.6·interest + 0.25·quality + 0.15·freshness, top diversified with MMR, 20 cards, each with
 * a reason. Cached per day in feed_cache. Repos the user saved or dismissed never show again.
 */
export async function getUseFeed(
  supabase: Supabase,
  userId: string,
  githubLogin: string | null,
  prefs: FeedPrefs,
): Promise<FeedItem[]> {
  const [{ data: interests }, { data: cache }, { data: feedback }] = await Promise.all([
    supabase.from("user_interests").select("interest_vec, chips, updated_at").eq("user_id", userId).maybeSingle(),
    supabase.from("feed_cache").select("items, shown_ids, generated_at").eq("user_id", userId).eq("mode", "use").maybeSingle(),
    supabase.from("feedback").select("repo_id").eq("user_id", userId),
  ]);
  const acted = new Set((feedback ?? []).map((f) => Number(f.repo_id)));

  const fresh =
    cache &&
    Date.now() - new Date(cache.generated_at).getTime() < FEED_TTL_MS &&
    (!interests?.updated_at || new Date(cache.generated_at) >= new Date(interests.updated_at));
  if (fresh) return (cache.items as FeedItem[]).filter((it) => !acted.has(it.id));

  const vec = fromPgVector(interests?.interest_vec ?? null);
  const shown: number[] = ((cache?.shown_ids as number[] | undefined) ?? []).map(Number);
  const exclude = [...new Set([...acted, ...shown])];

  const { data: rows, error } = await supabase.rpc("feed_candidates", {
    query: vec ? `[${vec.join(",")}]` : null,
    match_count: CANDIDATES,
    exclude,
    content_langs: prefs.contentLangs.length ? prefs.contentLangs : null,
  });
  if (error) throw new Error(`feed candidates: ${error.message}`);

  const own = githubLogin ? `${githubLogin.toLowerCase()}/` : null;
  const now = new Date();
  const candidates = ((rows ?? []) as (Omit<Candidate, "embedding"> & { embedding: string })[])
    .map((r) => ({ ...r, embedding: fromPgVector(r.embedding) ?? [] }))
    .filter((r) => !own || !r.full_name.toLowerCase().startsWith(own))
    // Don't recommend a macOS-only app to someone on Windows (and so on).
    .filter((r) => {
      if (!prefs.platforms) return true;
      const only = platformHint({ description: r.description, topics: r.topics });
      return !only || prefs.platforms.includes(only);
    });

  const scored = candidates
    .map((r) => {
      const interest = vec ? interestScore(cosine(vec, r.embedding)) : 0.5;
      const score = useModeScore({
        interest,
        quality: qualityScore({ velocity30d: r.star_velocity_30d, readmeChars: r.readme_chars }),
        freshness: freshnessScore(r.pushed_at ? new Date(r.pushed_at) : null, now),
      });
      return { ...r, score: score - popularityPenalty(r.stars, prefs.discovery) };
    })
    .sort((a, b) => b.score - a.score);

  // Diversify the head of the ranking, then fill up to today's count.
  const head = mmr(scored.slice(0, MMR_DIVERSIFY_TOP * 3), (r) => r.score, MMR_DIVERSIFY_TOP);
  const picked = [...head, ...scored.filter((r) => !head.includes(r))].slice(0, CARDS_PER_DAY);

  const reasons = await reasonContext(supabase, userId, (interests?.chips as string[] | undefined) ?? []);
  const { data: health } = await supabase
    .from("repo_health")
    .select("repo_id, maintainer_response_h, n_outside")
    .in("repo_id", picked.map((r) => r.id));
  const replyOf = new Map((health ?? []).map((h) => [Number(h.repo_id), replyLabel(h.maintainer_response_h as number | null, h.n_outside as number)]));
  const items: FeedItem[] = picked.map((r) => {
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
        tasteMatch: !!vec,
        language: r.primary_lang,
        writesLanguage: !!r.primary_lang && reasons.languages.has(r.primary_lang.toLowerCase()),
        pushedAt: r.pushed_at ? new Date(r.pushed_at) : null,
        velocity30d: r.star_velocity_30d,
        now,
      }),
    };
  });

  await supabase.from("feed_cache").upsert(
    {
      user_id: userId,
      mode: "use",
      items,
      shown_ids: [...shown, ...items.map((i) => i.id)].slice(-SHOWN_MEMORY),
      generated_at: now.toISOString(),
    },
    { onConflict: "user_id,mode" },
  );
  return items;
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
