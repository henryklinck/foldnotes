import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Service-role client: bypasses row-level security, so it is used only on
// the server (the agent run) and every query filters by user or paper id
// explicitly. SUPABASE_SERVICE_ROLE_KEY must never reach the browser.
export function createAdminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Supabase URL or service role key is not set.");
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
