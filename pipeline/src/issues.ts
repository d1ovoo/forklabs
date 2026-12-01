/**
 * Issue stage (SPEC §5 step 5, §6.4): for every onboarded user, their nearest pool repos;
 * fetch those repos' open issues; score new or changed ones with the LLM in batches; keep the
 * issues table in step with what's open. Nothing is ever re-scored unless the issue changed.
 */
import { issueScore } from "@forklabs/core";
import { config } from "./config";
import type { Db } from "./db";
import { fetchOpenIssues, type OpenIssue } from "./github/issues";
import { LlmBudgetExhausted, type Llm } from "./llm";
import { chunk, log } from "./util";

const SYSTEM = `You rate GitHub issues for a developer deciding whether they could fix one as an outside contributor.
Return ONLY a JSON object: {"issues": [ {"number": <issue number>, "scope": 1-5, "clarity": 1-5, "codebase_knowledge_needed": 1-5, "skills": ["..."], "summary": "...", "is_actionable": true|false}, ... ]} with one entry per issue given.
- scope: size of the change. 1 = a line or two, 2 = one small function or file, 3 = a few files, 4 = a feature, 5 = a large redesign.
- clarity: 1 = vague, nobody could start; 3 = the goal is clear but details are missing; 5 = exact expected behaviour, reproduction or acceptance criteria given.
- codebase_knowledge_needed: 1 = none (docs, typos, a self-contained fix); 3 = must understand one module; 5 = must understand the whole architecture.
- skills: lowercase programming languages, frameworks or areas needed, most important first (e.g. "python", "react", "css", "docs"). At most 4.
- summary: one plain sentence, at most 20 words, saying what needs to be done.
- is_actionable: false for questions, support requests, discussions, proposals nobody agreed to, tracking/meta issues, or anything that can't be done as a single pull request.`;

type Rated = {
  number: number;
  scope: number;
  clarity: number;
  codebase_knowledge_needed: number;
  skills: string[];
  summary: string;
  is_actionable: boolean;
};

const in15 = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 5;

export function validRating(r: Partial<Rated>): r is Rated {
  return (
    typeof r.number === "number" &&
    in15(r.scope) &&
    in15(r.clarity) &&
    in15(r.codebase_knowledge_needed) &&
    Array.isArray(r.skills) &&
    typeof r.summary === "string" &&
    typeof r.is_actionable === "boolean"
  );
}

function userPrompt(repo: { full_name: string; primary_lang: string | null }, issues: OpenIssue[]) {
  const parts = issues.map(
    (i) =>
      `### Issue #${i.number}: ${i.title}\nLabels: ${i.labels.join(", ") || "none"} | Comments: ${i.comments}\n${i.body.replace(/\r/g, "").trim() || "(no description)"}`,
  );
  return `Repository: ${repo.full_name} (main language: ${repo.primary_lang ?? "unknown"})\n\n${parts.join("\n\n")}`;
}

/**
 * Nearest repos, reordered so those in a language the user writes come first (nearest-first
 * within each group). Issues there are the ones most likely to pass the user's level filter.
 */
export function languagesFirst(rows: { id: number; primary_lang: string | null }[], writes: ReadonlySet<string>): number[] {
  const mine = rows.filter((r) => r.primary_lang && writes.has(r.primary_lang.toLowerCase()));
  const rest = rows.filter((r) => !mine.includes(r));
  return [...mine, ...rest].map((r) => Number(r.id));
}

export async function runIssueStage(db: Db, llm: Llm | null, nodeIdOf: Map<number, string>, now: Date) {
  // 1. Candidate repos: each user's nearest repos, interleaved so everyone gets coverage.
  // Every user can open the Contribute view, so everyone with an interest vector gets issues.
  const { data: users, error } = await db.from("profiles").select("id, content_langs").not("mode", "is", null);
  if (error) throw new Error(`issue users: ${error.message}`);
  const { data: vecs } = users?.length
    ? await db.from("user_interests").select("user_id, interest_vec").in("user_id", users.map((u) => u.id)).not("interest_vec", "is", null)
    : { data: [] };
  const vecOf = new Map((vecs ?? []).map((v) => [v.user_id as string, v.interest_vec as string]));

  const lists: number[][] = [];
  for (const u of users ?? []) {
    const interest = vecOf.get(u.id as string);
    if (!interest) continue;
    // Skip repos this user already acted on or was shown in Contribute, so scoring moves on to
    // the next-nearest repos and the endless feed keeps having issues to show.
    const [{ data: fb }, { data: cache }, { data: levels }, { data: stack }] = await Promise.all([
      db.from("feedback").select("repo_id").eq("user_id", u.id),
      db.from("feed_cache").select("shown_ids").eq("user_id", u.id).eq("mode", "contribute").maybeSingle(),
      db.from("user_skill_levels").select("skill").eq("user_id", u.id),
      db.from("user_skills").select("detected_stack").eq("user_id", u.id).maybeSingle(),
    ]);
    const writes = new Set([
      ...(levels ?? []).map((l) => String(l.skill).toLowerCase()),
      ...Object.keys((stack?.detected_stack as Record<string, number> | null) ?? {}).map((k) => k.toLowerCase()),
    ]);
    const seen = [...new Set([...(fb ?? []).map((f) => Number(f.repo_id)), ...((cache?.shown_ids as number[] | null) ?? []).map(Number)])];
    const { data } = await db.rpc("feed_candidates", {
      query: interest,
      match_count: config.issues.reposPerUser * 3, // a wider net, then languages the user writes first
      exclude: seen,
      content_langs: (u.content_langs as string[] | null) ?? ["en"],
    });
    lists.push(languagesFirst((data ?? []) as { id: number; primary_lang: string | null }[], writes).slice(0, config.issues.reposPerUser));
  }
  const order: number[] = [];
  for (let k = 0; k < config.issues.reposPerUser; k++) for (const l of lists) if (l[k] !== undefined && !order.includes(l[k]!)) order.push(l[k]!);
  const repoIds = order.filter((id) => nodeIdOf.has(id));
  if (!repoIds.length) {
    log("issues", "no onboarded users yet");
    return { repos: 0 };
  }

  // 2. Open issues for those repos.
  const open = await fetchOpenIssues(
    repoIds.map((id) => nodeIdOf.get(id)!),
    now,
    Date.now() + config.issues.fetchBudgetMinutes * 60_000,
  );

  // 3. Sync the table: drop issues that closed or stopped qualifying; keep scores for unchanged ones.
  const { data: existingRows } = await db.from("issues").select("id, repo_id, updated_at, scored_at").in("repo_id", [...open.keys()]);
  const existing = new Map((existingRows ?? []).map((r) => [Number(r.id), r]));
  const openIds = new Set([...open.values()].flat().map((i) => i.id));
  const gone = [...existing.keys()].filter((id) => !openIds.has(id));
  for (const batch of chunk(gone, 500)) await db.from("issues").delete().in("id", batch);

  const toScore: OpenIssue[] = [];
  const meta: Record<string, unknown>[] = [];
  for (const issues of open.values()) {
    for (const i of issues) {
      const row = existing.get(i.id);
      const changed = !row || !row.scored_at || new Date(row.updated_at).getTime() !== new Date(i.updatedAt).getTime();
      meta.push({ id: i.id, repo_id: i.repoId, number: i.number, title: i.title, url: i.url, updated_at: i.updatedAt, labels: i.labels, comments: i.comments });
      if (changed) toScore.push(i);
    }
  }
  for (const batch of chunk(meta, 500)) await db.from("issues").upsert(batch, { onConflict: "id" });

  // 4. Score what's new or changed, repo by repo, until the token budget runs out.
  let scored = 0;
  let budgetHit = false;
  if (llm && toScore.length) {
    const { data: repos } = await db.from("repos").select("id, full_name, primary_lang").in("id", [...new Set(toScore.map((i) => i.repoId))]);
    const repoOf = new Map((repos ?? []).map((r) => [Number(r.id), r as { full_name: string; primary_lang: string | null }]));
    const byRepo = new Map<number, OpenIssue[]>();
    for (const i of toScore) byRepo.set(i.repoId, [...(byRepo.get(i.repoId) ?? []), i]);
    try {
      for (const repoId of repoIds) {
        const issues = byRepo.get(repoId);
        const repo = repoOf.get(repoId);
        if (!issues || !repo) continue;
        for (const batch of chunk(issues, config.issues.scoreBatch)) {
          const res = await llm.json<{ issues: Partial<Rated>[] }>(SYSTEM, userPrompt(repo, batch));
          const rows = (res?.issues ?? [])
            .filter(validRating)
            .map((r) => ({ r, issue: batch.find((i) => i.number === r.number) }))
            .filter((x): x is { r: Rated; issue: OpenIssue } => !!x.issue)
            .map(({ r, issue }) => ({
              id: issue.id,
              repo_id: issue.repoId,
              number: issue.number,
              title: issue.title,
              url: issue.url,
              updated_at: issue.updatedAt,
              labels: issue.labels,
              comments: issue.comments,
              scope: r.scope,
              clarity: r.clarity,
              knowledge_needed: r.codebase_knowledge_needed,
              skills: r.skills.slice(0, 4).map((s) => String(s).toLowerCase().slice(0, 40)),
              summary: r.summary.slice(0, 200),
              is_actionable: r.is_actionable,
              issue_score: issueScore({ scope: r.scope, clarity: r.clarity, knowledgeNeeded: r.codebase_knowledge_needed }),
              model: llm.model,
              scored_at: now.toISOString(),
            }));
          if (rows.length) await db.from("issues").upsert(rows, { onConflict: "id" });
          scored += rows.length;
        }
      }
    } catch (err) {
      if (!(err instanceof LlmBudgetExhausted)) throw err;
      budgetHit = true;
      log("issues", "token budget reached; the rest is scored tomorrow");
    }
  }
  const stats = { users: users?.length ?? 0, repos: repoIds.length, open: openIds.size, closedOrGone: gone.length, toScore: toScore.length, scored, budgetHit, llm: llm?.usage() ?? null };
  log("issues", "done", stats);
  return stats;
}
