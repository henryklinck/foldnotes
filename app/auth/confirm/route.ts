import { createClient } from "@/lib/supabase/server";
import { type EmailOtpType } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { type NextRequest } from "next/server";

// Handles links from Supabase emails (password reset, email confirmation).
// Supports both link styles: `?code=` (the default email templates, PKCE) and
// `?token_hash=&type=` (custom email templates).
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const token_hash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const next = safeNext(searchParams.get("next"));

  // Supabase reports link problems (expired, already used) in the query string.
  const linkError = searchParams.get("error_description");
  if (linkError) {
    redirect(`/auth/error?error=${encodeURIComponent(linkError)}`);
  }

  if (!code && !(token_hash && type)) {
    redirect(
      `/auth/error?error=${encodeURIComponent("No code or token hash in the link")}`,
    );
  }

  const supabase = await createClient();
  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : await supabase.auth.verifyOtp({ type: type!, token_hash: token_hash! });

  if (error) {
    redirect(`/auth/error?error=${encodeURIComponent(error.message)}`);
  }
  redirect(next);
}

// Only allow redirects to paths inside this app.
function safeNext(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) {
    return "/library";
  }
  return next;
}
