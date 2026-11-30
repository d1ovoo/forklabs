"use server";

import { cacheLife } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type ReadmeResult =
  | { ok: true; fullName: string; homepage: string | null; readmePath: string; markdown: string }
  | { ok: false; fullName: string | null };

const MAX_CHARS = 120_000;

/** README text from GitHub's raw CDN (no API rate limit), cached for a few hours per repo. */
async function fetchRaw(fullName: string, path: string): Promise<string | null> {
  "use cache";
  cacheLife("hours");
  const res = await fetch(`https://raw.githubusercontent.com/${fullName}/HEAD/${path.split("/").map(encodeURIComponent).join("/")}`);
  if (!res.ok) return null;
  return (await res.text()).slice(0, MAX_CHARS);
}

export async function getReadme(repoId: number): Promise<ReadmeResult> {
  if (!Number.isSafeInteger(repoId) || repoId <= 0) return { ok: false, fullName: null };
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) redirect("/login");

  const { data: repo } = await supabase.from("repos").select("full_name, homepage, readme_path").eq("id", repoId).maybeSingle();
  if (!repo?.full_name || !repo.readme_path) return { ok: false, fullName: repo?.full_name ?? null };
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo.full_name)) return { ok: false, fullName: null };

  const markdown = await fetchRaw(repo.full_name, repo.readme_path);
  if (markdown === null) return { ok: false, fullName: repo.full_name };
  const homepage = typeof repo.homepage === "string" && /^https?:\/\//.test(repo.homepage) ? repo.homepage : null;
  return { ok: true, fullName: repo.full_name, homepage, readmePath: repo.readme_path, markdown };
}
