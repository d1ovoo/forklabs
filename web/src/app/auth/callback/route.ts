import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * OAuth return point. Exchanges the code for a session.
 * SPEC §3 Step 0: the GitHub provider_token is only available here. Reading public repos,
 * languages and stars from it lands with onboarding (SPEC §9 step 3).
 */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  let next = searchParams.get("next") ?? "/feed";
  if (!next.startsWith("/") || next.startsWith("//")) next = "/feed";

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const forwardedHost = request.headers.get("x-forwarded-host");
      if (process.env.NODE_ENV !== "development" && forwardedHost) {
        return NextResponse.redirect(`https://${forwardedHost}${next}`);
      }
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  const reason = searchParams.get("error") ? "denied" : "exchange";
  return NextResponse.redirect(`${origin}/auth/error?reason=${reason}`);
}
