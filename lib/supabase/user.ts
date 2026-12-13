import { createClient } from "@/lib/supabase/server";

// The signed-in user's id for server components and server actions, plus a
// Supabase client that runs as that user (so row-level security applies).
export async function getUserClient() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub ?? null;
  return { supabase, userId };
}
