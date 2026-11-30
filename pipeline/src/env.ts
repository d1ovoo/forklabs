/** Environment: secrets come only from env vars (pipeline/.env locally, Actions secrets in CI). */

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing env var ${name}. See pipeline/.env.example.`);
  return value;
}

export function githubToken(): string {
  // GH_PAT is the documented secret; GITHUB_TOKEN works for small manual runs.
  return required("GH_PAT", process.env.GH_PAT ?? process.env.GITHUB_TOKEN);
}

export function supabaseEnv(): { url: string; key: string } {
  return {
    url: required("SUPABASE_URL", process.env.SUPABASE_URL),
    key: required("SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY),
  };
}
