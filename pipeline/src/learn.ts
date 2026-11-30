/**
 * Learning stage (SPEC §6.6): fold each user's new feedback into their interest vector (Rocchio),
 * and tally the "why not" answers that adjust their feed directly. Runs nightly, so a click never
 * reshuffles the day's cards mid-session.
 */
import { cosine, fromPgVector, rocchio, toPgVector, type FeedbackSignal } from "@forklabs/core";
import type { Db } from "./db";
import { log } from "./util";

type Fb = { user_id: string; repo_id: number; action: "save" | "dismiss" | "contributed"; reason: string | null; created_at: string };

export async function runLearnStage(db: Db, now: Date) {
  const { data: users, error } = await db.from("user_interests").select("user_id, interest_vec, chips, feedback_applied_at, lang_dislikes, inactive_dislikes");
  if (error) throw new Error(`learn users: ${error.message}`);
  const { data: chipRows } = await db.from("topic_chips").select("id, embedding");
  const chipVec = new Map((chipRows ?? []).map((c) => [c.id as string, fromPgVector(c.embedding)]));

  let updated = 0;
  let signals = 0;
  for (const u of users ?? []) {
    let q = db.from("feedback").select("user_id, repo_id, action, reason, created_at").eq("user_id", u.user_id).order("created_at");
    if (u.feedback_applied_at) q = q.gt("created_at", u.feedback_applied_at);
    const { data: fbRows } = await q;
    const feedback = (fbRows ?? []) as Fb[];
    if (!feedback.length) continue;

    const { data: repos } = await db.from("repos").select("id, primary_lang, embedding").in("id", [...new Set(feedback.map((f) => Number(f.repo_id)))]);
    const repoOf = new Map((repos ?? []).map((r) => [Number(r.id), { lang: r.primary_lang as string | null, vec: fromPgVector(r.embedding) }]));
    const chips = ((u.chips as string[] | null) ?? []).map((id) => chipVec.get(id)).filter((v): v is number[] => !!v);

    const langDislikes = { ...((u.lang_dislikes as Record<string, number> | null) ?? {}) };
    let inactive = Number(u.inactive_dislikes ?? 0);
    const sig: FeedbackSignal[] = [];
    for (const f of feedback) {
      const repo = repoOf.get(Number(f.repo_id));
      if (f.reason === "language" && repo?.lang) langDislikes[repo.lang] = (langDislikes[repo.lang] ?? 0) + 1;
      if (f.reason === "inactive") inactive++;
      if (!repo?.vec) continue;
      // "Not my topic": also step away from the user's chip that this repo sits closest to.
      const topicDislike =
        f.reason === "topic" && chips.length ? chips.reduce((best, c) => (cosine(c, repo.vec!) > cosine(best, repo.vec!) ? c : best)) : null;
      sig.push({ action: f.action, embedding: repo.vec, topicDislike });
    }

    const vec = rocchio(fromPgVector(u.interest_vec as string | null), sig);
    // updated_at stays put on purpose: it marks onboarding edits, which rebuild the feed immediately.
    const { error: upErr } = await db
      .from("user_interests")
      .update({
        interest_vec: vec ? toPgVector(vec) : u.interest_vec,
        lang_dislikes: langDislikes,
        inactive_dislikes: inactive,
        feedback_applied_at: feedback[feedback.length - 1]!.created_at,
      })
      .eq("user_id", u.user_id);
    if (upErr) throw new Error(`learn update: ${upErr.message}`);
    updated++;
    signals += sig.length;
  }

  // Feeds older than half a day get rebuilt on the next visit, from tonight's pool, issues and learning.
  const { error: delErr } = await db.from("feed_cache").delete().lt("generated_at", new Date(now.getTime() - 12 * 3_600_000).toISOString());
  if (delErr) throw new Error(`refresh feeds: ${delErr.message}`);

  log("learn", `updated ${updated} users from ${signals} signals`);
  return { users: updated, signals };
}
