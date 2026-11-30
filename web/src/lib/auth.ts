import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type CurrentUser = {
  id: string;
  githubLogin: string | null;
  avatarUrl: string | null;
};

/** Data access layer: the one place that reads the session. Redirects to /login when signed out. */
export async function getCurrentUser(): Promise<CurrentUser> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("github_login")
    .eq("id", claims.sub)
    .maybeSingle();

  const meta = (claims.user_metadata ?? {}) as Record<string, unknown>;
  return {
    id: claims.sub,
    githubLogin: profile?.github_login ?? (typeof meta.user_name === "string" ? meta.user_name : null),
    avatarUrl: typeof meta.avatar_url === "string" ? meta.avatar_url : null,
  };
}
