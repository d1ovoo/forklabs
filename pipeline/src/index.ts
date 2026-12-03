/**
 * forklabs nightly pipeline, v0 (docs/SPEC.md §5, build step 2). Run with `pnpm nightly`.
 *
 *   chips     keep topic_chips (onboarding) in sync with packages/core/chips.ts, embedded
 *   discover  GitHub Search: repos (≥5 stars, not fork/archived/mirror/template) pushed since the last run
 *   show hn   Show HN posts linking to GitHub (HN Algolia API); unknown repos join the finds
 *   filter    junk patterns (dotfiles, awesome lists, homework, spam…) on search metadata
 *   screen    GraphQL, cheap: flags, stars, README for new finds, pool members seen tonight, members due a re-check
 *   history   GraphQL, rate-limited: non-bot push days from recent commits, best candidates first, under a time budget
 *   upkeep    star snapshot for every other pool member; push days age out
 *   pool      popular or small-and-alive, ranked by pool priority, capped
 *   learn     feedback → interest vectors (Rocchio), why-not tallies; stale feeds cleared
 *   issues    each user's nearest repos: open issues, LLM-scored when new or changed (Groq)
 *   health    maintainer response, outside-PR review/merge rates, activity (SPEC §6.3), budgeted
 *   enrich    README text + language shares for new or changed READMEs
 *   embed     gte-small over name + description + topics + cleaned README
 *
 * Flags: --dry-run (no database), --max-discover N, --max-embed N, --skip-embed,
 *        --history-minutes N, --lookback-hours N (window start when no previous run), --from ISO, --until ISO
 */
import { mkdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { README_MIN_CHARS, computeHealth, contentLanguage, historyPriority, isEarly, poolPriority } from "@forklabs/core";
import { config } from "./config";
import * as store from "./db";
import { syncChips } from "./chips";
import { embedTexts } from "./embed";
import { junkCheck, readmeSaysUnmaintained, type JunkVerdict } from "./filters";
import { graphqlPointsUsed } from "./github/client";
import { enrichRepos } from "./github/enrich";
import { fetchHealthInputs } from "./github/health";
import { runIssueStage } from "./issues";
import { runLearnStage } from "./learn";
import { createLlm } from "./llm";
import { discoverPushedRepos } from "./github/search";
import { fetchActivity, fetchStarCounts, screenRepos } from "./github/verify";
import { decide, trimToCap, upkeep, type RepoRow } from "./pool";
import { cleanReadme, embeddingInput } from "./readme";
import { runShowHnStage } from "./showhn";
import { chunk, log } from "./util";

const { values: args } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    "max-discover": { type: "string" },
    "max-embed": { type: "string" },
    "skip-embed": { type: "boolean", default: false },
    "history-minutes": { type: "string" },
    "lookback-hours": { type: "string" },
    from: { type: "string" },
    until: { type: "string" },
  },
});

const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));
const tally = (m: Record<string, number>, k: string) => (m[k] = (m[k] ?? 0) + 1);
const DAY_MS = 86_400_000;

async function main() {
  const started = Date.now();
  const now = new Date();
  const dryRun = args["dry-run"]!;
  const db = dryRun ? null : store.connect();
  const stats: Record<string, unknown> = { dryRun };

  // ── window ────────────────────────────────────────────────────────────────
  const until = args.until ? new Date(args.until) : new Date(now.getTime() - config.search.settleMinutes * 60_000);
  const previous = db && !args.from ? await store.lastDiscoverUntil(db) : null;
  const lookbackMs = (num(args["lookback-hours"]) ?? config.defaultLookbackHours) * 3_600_000;
  const from = args.from ? new Date(args.from) : (previous ?? new Date(until.getTime() - lookbackMs));
  log("run", `window ${from.toISOString()} → ${until.toISOString()}`, { dryRun });
  const runId = db ? await store.startRun(db, from, until) : null;

  try {
    if (db) await syncChips(db);

    // ── discover + filter ───────────────────────────────────────────────────
    const { repos: found, stats: discoverStats } = await discoverPushedRepos(from, until, { maxRepos: num(args["max-discover"]) });
    stats.discover = { repos: found.size, ...discoverStats };
    log("discover", `${found.size} repos`, discoverStats);

    // ── Show HN: posts linking to GitHub; unknown repos join tonight's finds ──
    const pool = db ? await store.loadPool(db) : new Map<number, RepoRow>();
    const rejectedSince = new Date(now.getTime() - config.pool.recheckRejectedAfterDays * DAY_MS);
    let showHnIds = new Set<number>();
    const showHnFinds = new Set<number>();
    try {
      const hn = await runShowHnStage(db, now, new Set(pool.keys()), (ids) => (db && ids.length ? store.recentlyRejected(db, ids, rejectedSince) : Promise.resolve(new Set<number>())));
      for (const r of hn.repos) {
        if (!found.has(r.id)) found.set(r.id, r);
        showHnFinds.add(r.id);
      }
      showHnIds = hn.ids;
      stats.showHn = hn.stats;
    } catch (err) {
      // A source being down must not cost the night: GitHub discovery carries on alone.
      stats.showHn = { error: String(err) };
      log("showhn", "skipped", { error: String(err) });
    }

    const rejected: Record<string, number> = {};
    const junk = new Map<number, JunkVerdict>();
    for (const r of found.values()) {
      const v = junkCheck({ owner: r.owner.login, name: r.name, description: r.description, topics: r.topics });
      junk.set(r.id, v);
      if (v.verdict === "junk") tally(rejected, v.reason);
    }
    const clean = [...found.values()].filter((r) => junk.get(r.id)!.verdict !== "junk");

    // ── who gets screened ───────────────────────────────────────────────────
    const newFinds = clean.filter((r) => !pool.has(r.id));
    const skip =
      db && newFinds.length
        ? await store.recentlyRejected(db, newFinds.map((r) => r.id), rejectedSince)
        : new Set<number>();
    const fresh = newFinds.filter((r) => !skip.has(r.id));
    const seenMembers = clean.filter((r) => pool.has(r.id));
    const dueBefore = now.getTime() - config.pool.reverifyAfterDays * DAY_MS;
    const dueMembers = [...pool.values()].filter((r) => new Date(r.verified_at).getTime() < dueBefore);

    // Search already gave us stars and the fork/archived/mirror/template flags, so new finds skip
    // the screen: the history query fetches their README alongside the commits. Only pool members
    // seen tonight (not due a full re-check) need the light screen, to catch README changes.
    const dueIds = new Set(dueMembers.map((r) => r.node_id));
    const screenIds = seenMembers.map((r) => r.node_id).filter((id) => !dueIds.has(id));
    log("screen", `screening ${screenIds.length} pool members`, { new: fresh.length, skippedRecentlyRejected: skip.size, seenMembers: seenMembers.length, dueMembers: dueMembers.length });
    const { found: screenedList, missing } = await screenRepos(screenIds, Date.now() + config.screen.budgetMinutes * 60_000);
    const screened = new Map(screenedList.map((s) => [s.nodeId, s]));

    // ── commit history, best candidates first, within the budget ───────────
    const searchByNode = new Map(clean.map((r) => [r.node_id, r]));
    const rank = new Map(
      fresh.map((r) => [
        r.id,
        historyPriority({
          stars: r.stargazers_count,
          createdAt: new Date(r.created_at),
          hasDescription: !!r.description,
          topicCount: r.topics.length,
          hasLicense: !!r.license?.spdx_id,
          onShowHn: showHnFinds.has(r.id),
          now,
        }),
      ]),
    );
    const queue = [
      ...dueMembers.map((r) => r.node_id),
      ...[...fresh].sort((a, b) => rank.get(b.id)! - rank.get(a.id)!).map((r) => r.node_id),
    ];
    const budgetMs = (num(args["history-minutes"]) ?? config.history.budgetMinutes) * 60_000;
    const { activity, screened: checked, attempted, timeouts } = await fetchActivity(queue, now, Date.now() + budgetMs);
    for (const [id, sc] of checked) screened.set(id, sc);
    const waiting = fresh.filter((r) => !checked.has(r.node_id)).length;
    stats.history = { queued: queue.length, checked: activity.size, attempted, timeouts, notChecked: queue.length - attempted };
    log("history", `${activity.size} of ${queue.length} checked`, stats.history as Record<string, unknown>);

    // ── decide ──────────────────────────────────────────────────────────────
    const kept: RepoRow[] = [];
    const readmeChanged = new Set<number>();
    const drop = new Set<number>();
    const rejections: { id: number; outcome: string }[] = [];
    for (const s of screened.values()) {
      const existing = pool.get(s.id) ?? null;
      const search = searchByNode.get(s.nodeId) ?? null;
      const verdict =
        junk.get(s.id) ??
        junkCheck({ owner: s.fullName.split("/")[0]!, name: s.fullName.split("/")[1]!, description: existing?.description ?? null, topics: existing?.topics ?? [] });
      const d = decide({ screen: s, activity: activity.get(s.nodeId) ?? null, search, existing, junk: verdict, now });
      if (d.keep) {
        kept.push(d.row);
        if (d.readmeChanged) readmeChanged.add(d.row.id);
      } else if (d.reason !== "activity not checked yet") {
        tally(rejected, d.reason);
        if (existing) drop.add(existing.id);
        else rejections.push({ id: s.id, outcome: d.reason });
      }
    }
    for (const nodeId of missing) {
      const member = [...pool.values()].find((r) => r.node_id === nodeId);
      if (member) drop.add(member.id);
    }

    // ── upkeep for members nothing else touched ─────────────────────────────
    const touched = new Set([...screened.values()].map((s) => s.id));
    const untouched = [...pool.values()].filter((r) => !touched.has(r.id) && !drop.has(r.id));
    const starCounts = await fetchStarCounts(untouched.map((r) => r.node_id));
    let agedOut = 0;
    for (const r of untouched) {
      const s = starCounts.get(r.node_id);
      if (!s) kept.push(r); // lookup failed: keep as is
      else if (s.gone) drop.add(r.id);
      else {
        const next = upkeep(r, s.stars, now);
        if (next) kept.push(next);
        else {
          drop.add(r.id);
          agedOut++;
        }
      }
    }

    // ── cap + write ─────────────────────────────────────────────────────────
    const { keep, drop: overCap } = trimToCap(kept, new Set(pool.keys()), config.pool.cap, showHnIds);
    for (const r of overCap) if (pool.has(r.id)) drop.add(r.id);
    const doors: Record<string, number> = {};
    for (const r of keep) tally(doors, r.pool_door);
    stats.pool = {
      before: pool.size,
      after: keep.length,
      added: keep.filter((r) => !pool.has(r.id)).length,
      dropped: drop.size,
      agedOut,
      overCap: overCap.length,
      notCheckedTonight: waiting,
      checkedFresh: fresh.filter((r) => checked.has(r.node_id)).length,
      doors,
      unclear: keep.filter((r) => r.review_flag).length,
    };
    stats.rejected = rejected;
    log("pool", `${keep.length} in pool after this run`, stats.pool as Record<string, unknown>);
    log("pool", "rejections", rejected);

    // One-off catch-up: embedded members whose language was never read from their README.
    const unknownLang = keep.filter((r) => r.embedded_at && !r.content_lang && r.readme_path);
    if (unknownLang.length && !args["skip-embed"]) {
      const texts = await enrichRepos(unknownLang.map((r) => ({ nodeId: r.node_id, readmePath: r.readme_path! })));
      for (const r of unknownLang) {
        const e = texts.get(r.node_id);
        if (e) r.content_lang = contentLanguage(`${r.description ?? ""}
${e.readmeText ? cleanReadme(e.readmeText) : ""}`);
      }
      log("lang", `read language for ${unknownLang.length} pool members`);
    }

    // ── health (SPEC §6.3): best repos first, refreshed every two weeks, time-budgeted ──
    const healthRows: Record<string, unknown>[] = [];
    if (db) {
      const meta = await store.loadHealthMeta(db);
      const staleBefore = now.getTime() - config.health.refreshAfterDays * DAY_MS;
      const due = [...keep]
        .filter((r) => !meta.has(r.id) || meta.get(r.id)!.computedAt.getTime() < staleBefore)
        .sort((a, b) => b.pool_priority - a.pool_priority);
      const inputs = await fetchHealthInputs(due.map((r) => r.node_id), now, Date.now() + config.health.budgetMinutes * 60_000);
      for (const r of due) {
        const h = inputs.get(r.node_id);
        if (!h) continue;
        const res = computeHealth({ ...h, pushDays30d: r.push_days_30d, sizeKb: r.size_kb, readmeChars: r.readme_chars, now });
        meta.set(r.id, { computedAt: now, nOutside: res.nOutside });
        healthRows.push({
          repo_id: r.id,
          activity: res.activity,
          maintainer_response_h: res.responseH,
          outside_review_rate: res.reviewRate,
          outside_merge_rate: res.mergeRate,
          approachability: res.approachability,
          n_outside: res.nOutside,
          has_contributing: h.hasContributing,
          good_first_issues: h.goodFirstIssues,
          health_score: res.score,
          computed_at: now.toISOString(),
        });
      }
      // Early project: small, and young or with few outsiders so far.
      for (const r of keep) r.is_early = isEarly(new Date(r.created_at), r.stars, now, meta.get(r.id)?.nOutside);
      stats.health = { due: due.length, computed: healthRows.length };
    }

    if (db) {
      await store.upsertRepos(db, keep);
      // Health rows reference repos, so they go in after the pool upsert.
      if (healthRows.length) await store.upsertHealth(db, healthRows);

      // Issues for each user's nearest repos (LLM-scored; skipped without GROQ_API_KEY).
      stats.issues = await runIssueStage(db, await createLlm(), new Map(keep.map((r) => [r.id, r.node_id])), now);

      // Learn from feedback, then let feeds rebuild from tonight's data.
      stats.learn = await runLearnStage(db, now);
      await store.deleteRepos(db, [...drop]);
      await store.recordRejections(db, rejections, now);
      await store.pruneRejections(db, new Date(now.getTime() - config.pool.recheckRejectedAfterDays * DAY_MS));
    }

    // ── enrich + embed ──────────────────────────────────────────────────────
    let toEmbed = keep.filter((r) => readmeChanged.has(r.id) || !r.embedded_at);
    const maxEmbed = num(args["max-embed"]);
    if (maxEmbed !== undefined) toEmbed = [...toEmbed].sort((a, b) => b.pool_priority - a.pool_priority).slice(0, maxEmbed);
    const embedStats = { needed: toEmbed.length, embedded: 0, readmeTooShort: 0, unmaintained: 0, fetchFailed: 0 };

    if (!args["skip-embed"] && toEmbed.length > 0) {
      const enriched = await enrichRepos(toEmbed.map((r) => ({ nodeId: r.node_id, readmePath: r.readme_path! })));
      const ready: { row: RepoRow; text: string }[] = [];
      const turnedAway: { id: number; outcome: string }[] = [];
      for (const r of toEmbed) {
        const e = enriched.get(r.node_id);
        if (!e) {
          embedStats.fetchFailed++;
          continue;
        }
        const readme = e.readmeText ? cleanReadme(e.readmeText) : "";
        if (readme.length < README_MIN_CHARS) {
          turnedAway.push({ id: r.id, outcome: "README too short" });
          embedStats.readmeTooShort++;
          continue;
        }
        if (readmeSaysUnmaintained(readme)) {
          turnedAway.push({ id: r.id, outcome: "README says unmaintained" });
          embedStats.unmaintained++;
          continue;
        }
        r.langs = e.langs;
        r.primary_lang = e.primaryLang ?? r.primary_lang;
        r.readme_chars = readme.length;
        r.content_lang = contentLanguage(`${r.description ?? ""}
${readme}`);
        // The history query skips file sizes (slow), so the README size comes from its text.
        if (!r.readme_bytes) {
          r.readme_bytes = Buffer.byteLength(e.readmeText ?? "");
          r.pool_priority = poolPriority({ stars: r.stars, pushDays30d: r.push_days_30d, velocity30d: r.star_velocity_30d, readmeBytes: r.readme_bytes });
        }
        ready.push({ row: r, text: embeddingInput({ fullName: r.full_name, description: r.description, topics: r.topics, readme }, config.embed.inputChars) });
      }
      log("enrich", `${ready.length} ready to embed`, embedStats);

      if (db) {
        // "Has a README" means a real, living one: drop the rest and don't re-check them for a while.
        await store.deleteRepos(db, turnedAway.map((t) => t.id));
        await store.recordRejections(db, turnedAway, now);
      }
      // Embed and save in chunks, so a run stopped at the time limit keeps what it finished.
      const rows: (RepoRow & { embedding: number[]; embedded_at: string })[] = [];
      for (const part of chunk(ready, config.embed.saveEvery)) {
        const vectors = await embedTexts(part.map((x) => x.text));
        const embeddedAt = new Date().toISOString();
        const done = part.map((x, i) => ({ ...x.row, embedded_at: embeddedAt, embedding: vectors[i]! }));
        if (db) embedStats.embedded += await store.upsertEmbedded(db, done);
        else {
          rows.push(...done);
          embedStats.embedded += done.length;
        }
      }
      if (!db) {
        await writeDryRun({
          stats: { ...stats, embed: embedStats },
          sample: rows.slice(0, 30).map(({ embedding, ...r }) => ({ ...r, embeddingHead: embedding.slice(0, 4), text: ready.find((x) => x.row.id === r.id)?.text.slice(0, 300) })),
        });
      }
    }
    stats.embed = embedStats;
    // Feeds re-rank on the next visit, with everything this run added.
    if (db) await store.staleFeeds(db);
    stats.graphqlPoints = graphqlPointsUsed;
    stats.seconds = Math.round((Date.now() - started) / 1000);
    log("run", "done", stats);
    if (db && runId !== null) await store.finishRun(db, runId, "ok", stats);
  } catch (err) {
    log("run", "failed", { error: String(err) });
    // Whatever this run did finish (issues, pool, embeddings so far) should still reach feeds.
    if (db) await store.staleFeeds(db).catch(() => {});
    if (db && runId !== null) await store.finishRun(db, runId, "failed", stats, String(err).slice(0, 2000));
    throw err;
  }
}

async function writeDryRun(payload: unknown) {
  const dir = new URL("../.cache/", import.meta.url);
  await mkdir(dir, { recursive: true });
  await writeFile(new URL("dry-run.json", dir), JSON.stringify(payload, null, 2));
  log("run", "dry run written to pipeline/.cache/dry-run.json");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
