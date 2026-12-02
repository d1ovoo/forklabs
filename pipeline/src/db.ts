/** Supabase access for the pipeline (secret key: bypasses RLS, server-side only). */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "./config";
import { supabaseEnv } from "./env";
import type { RepoRow } from "./pool";
import { chunk, log } from "./util";

export type Db = SupabaseClient;

export function connect(): Db {
  const { url, key } = supabaseEnv();
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const ROW_COLUMNS =
  "id,node_id,full_name,description,homepage,primary_lang,langs,topics,license,owner_type,stars,star_days,star_counts,star_velocity_30d,push_dates,push_days_30d,commits_30d,size_kb,created_at,pushed_at,is_early,pool_door,pool_priority,review_flag,content_lang,readme_path,readme_hash,readme_bytes,readme_chars,embedded_at,verified_at";

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

/** The whole pool, without embeddings (~400 bytes a row). */
export async function loadPool(db: Db): Promise<Map<number, RepoRow>> {
  const pool = new Map<number, RepoRow>();
  for (let from = 0; ; from += config.db.pageSize) {
    const rows = check(
      await db.from("repos").select(ROW_COLUMNS).order("id").range(from, from + config.db.pageSize - 1),
      "load pool",
    ) as unknown as RepoRow[];
    for (const r of rows) pool.set(r.id, r);
    if (rows.length < config.db.pageSize) break;
  }
  return pool;
}

const isTimeout = (msg: string) => /timeout|canceling statement/i.test(msg);

/**
 * Upsert in batches under the API's 8 s statement limit. Updating a repos row also re-inserts it
 * into the vector index, so the time per row grows with the pool; a batch that times out is split
 * in half and retried, and a single row that still times out is skipped (logged) rather than
 * failing the night. Other errors still throw. Returns how many rows were written.
 */
async function resilientUpsert<T extends Record<string, unknown>>(
  db: Db, table: string, conflict: string, rows: T[], size: number, what: string,
): Promise<number> {
  let written = 0;
  let skipped = 0;
  const write = async (batch: T[]): Promise<void> => {
    const { error } = await db.from(table).upsert(batch as Record<string, unknown>[], { onConflict: conflict });
    if (!error) {
      written += batch.length;
      return;
    }
    if (!isTimeout(error.message)) throw new Error(`${what}: ${error.message}`);
    if (batch.length > 1) {
      const mid = Math.ceil(batch.length / 2);
      await write(batch.slice(0, mid));
      await write(batch.slice(mid));
      return;
    }
    skipped++;
    log("db", `${what}: skipped a row the database kept timing out on`, { id: batch[0]!.id ?? batch[0]!.repo_id });
  };
  for (const batch of chunk(rows, size)) await write(batch);
  if (skipped) log("db", `${what}: ${skipped} rows skipped after timeouts`);
  return written;
}

export async function upsertRepos(db: Db, rows: RepoRow[]) {
  return resilientUpsert(db, "repos", "id", rows, config.db.repoWriteBatch, "upsert repos");
}

export async function deleteRepos(db: Db, ids: number[]) {
  for (const batch of chunk(ids, config.db.writeBatch)) {
    check(await db.from("repos").delete().in("id", batch), "delete repos");
  }
}

/** Rows with their embedding (~4 KB of JSON each), so small batches. Returns how many were written. */
export async function upsertEmbedded(db: Db, rows: (RepoRow & { embedding: number[] })[]): Promise<number> {
  const payload = rows.map((r) => ({ ...r, embedding: `[${r.embedding.join(",")}]` }));
  return resilientUpsert(db, "repos", "id", payload, 25, "upsert embeddings");
}

// ── health ───────────────────────────────────────────────────────────────────

export async function loadHealthMeta(db: Db): Promise<Map<number, { computedAt: Date; nOutside: number }>> {
  const out = new Map<number, { computedAt: Date; nOutside: number }>();
  for (let from = 0; ; from += config.db.pageSize) {
    const rows = check(
      await db.from("repo_health").select("repo_id, computed_at, n_outside").order("repo_id").range(from, from + config.db.pageSize - 1),
      "load health",
    ) as { repo_id: number; computed_at: string; n_outside: number }[];
    for (const r of rows) out.set(Number(r.repo_id), { computedAt: new Date(r.computed_at), nOutside: r.n_outside });
    if (rows.length < config.db.pageSize) break;
  }
  return out;
}

export async function upsertHealth(db: Db, rows: Record<string, unknown>[]) {
  await resilientUpsert(db, "repo_health", "repo_id", rows, config.db.writeBatch, "upsert health");
}

// ── rejected-repo log ────────────────────────────────────────────────────────

/** Ids (out of `ids`) that were turned away since `since`. */
export async function recentlyRejected(db: Db, ids: number[], since: Date): Promise<Set<number>> {
  const out = new Set<number>();
  for (const batch of chunk(ids, 300)) {
    const rows = check(
      await db.from("repo_checks").select("id").in("id", batch).gte("checked_at", since.toISOString()),
      "read checks",
    ) as { id: number }[];
    for (const r of rows) out.add(r.id);
  }
  return out;
}

export async function recordRejections(db: Db, rows: { id: number; outcome: string }[], now: Date) {
  const payload = rows.map((r) => ({ ...r, checked_at: now.toISOString() }));
  for (const batch of chunk(payload, config.db.writeBatch)) {
    check(await db.from("repo_checks").upsert(batch, { onConflict: "id" }), "record checks");
  }
}

export async function pruneRejections(db: Db, before: Date) {
  check(await db.from("repo_checks").delete().lt("checked_at", before.toISOString()), "prune checks");
}

// ── run log ──────────────────────────────────────────────────────────────────

export async function lastDiscoverUntil(db: Db): Promise<Date | null> {
  const rows = check(
    await db.from("pipeline_runs").select("discover_until").eq("status", "ok").not("discover_until", "is", null).order("discover_until", { ascending: false }).limit(1),
    "read last run",
  ) as { discover_until: string }[];
  return rows[0] ? new Date(rows[0].discover_until) : null;
}

export async function startRun(db: Db, from: Date, until: Date): Promise<number> {
  const rows = check(
    await db.from("pipeline_runs").insert({ discover_from: from.toISOString(), discover_until: until.toISOString() }).select("id"),
    "start run",
  ) as { id: number }[];
  return rows[0]!.id;
}

export async function finishRun(db: Db, id: number, status: "ok" | "failed", stats: Record<string, unknown>, error?: string) {
  check(
    await db.from("pipeline_runs").update({ status, stats, error: error ?? null, finished_at: new Date().toISOString() }).eq("id", id),
    "finish run",
  );
}

/**
 * Make every cached feed ranking stale, so the next visit re-ranks with tonight's pool, issues and
 * learning. shown_ids stay: cards already delivered don't come back.
 */
export async function staleFeeds(db: Db) {
  const { error } = await db.from("feed_cache").update({ generated_at: "1970-01-01T00:00:00Z" }).gte("generated_at", "1970-01-02T00:00:00Z");
  if (error) throw new Error(`stale feeds: ${error.message}`);
}
