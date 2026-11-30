import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { detectedStack } from "@forklabs/core";

/**
 * SPEC §3 Step 0: the GitHub provider_token only exists right after sign-in, so read everything
 * needed now (public repos' languages, starred repos), store the derived profile, drop the token.
 * Best effort: a slow or failing GitHub never blocks sign-in.
 */
const MAX_REPOS = 25;
const TIME_LIMIT_MS = 8_000;
/** Build/config "languages" that say nothing about what someone can code. */
const NOT_SKILLS = new Set(["Dockerfile", "Makefile", "CMake", "Procfile", "Batchfile", "Nix", "HCL", "Jsonnet", "Roff", "M4", "Smarty"]);

type Repo = { name: string; owner: { login: string }; fork: boolean; pushed_at: string; languages_url: string };

async function gh<T>(url: string, token: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "forklabs" },
    signal,
  });
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${new URL(url).pathname}`);
  return res.json() as Promise<T>;
}

export async function importGitHubProfile(supabase: SupabaseClient, userId: string, token: string) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIME_LIMIT_MS);
  try {
    const [repos, starred] = await Promise.all([
      gh<Repo[]>(`https://api.github.com/user/repos?visibility=public&affiliation=owner&sort=pushed&per_page=100`, token, ctrl.signal),
      gh<{ id: number }[]>(`https://api.github.com/user/starred?per_page=100`, token, ctrl.signal).catch(() => []),
    ]);
    const own = repos.filter((r) => !r.fork).slice(0, MAX_REPOS);
    const withLangs = await Promise.all(
      own.map(async (r) => ({
        languages: await gh<Record<string, number>>(r.languages_url, token, ctrl.signal).catch(() => ({})),
        pushedAt: new Date(r.pushed_at),
      })),
    );
    const stack = detectedStack(withLangs, new Date(), NOT_SKILLS);
    const now = new Date().toISOString();

    await supabase
      .from("user_skills")
      .upsert({ user_id: userId, detected_stack: stack, imported_at: now, updated_at: now }, { onConflict: "user_id" });
    await supabase
      .from("user_interests")
      .upsert({ user_id: userId, starred_repo_ids: starred.map((s) => s.id), updated_at: now }, { onConflict: "user_id" });
  } catch (err) {
    console.error("GitHub import skipped:", err instanceof Error ? err.message : err);
  } finally {
    clearTimeout(timer);
  }
}
