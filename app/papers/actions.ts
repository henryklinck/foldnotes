"use server";

import { revalidatePath } from "next/cache";
import { getUserClient } from "@/lib/supabase/user";
import type { ActionState, ReadStatus } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const READ_STATUSES: ReadStatus[] = ["to_read", "read", "skip"];

// Both actions run as the signed-in user, so row-level security limits them
// to the user's own papers.

export async function setReadStatus(paperId: string, readStatus: ReadStatus): Promise<ActionState> {
  const { supabase, userId } = await getUserClient();
  if (!userId) return { error: "You are signed out. Sign in and try again." };
  if (!UUID.test(paperId) || !READ_STATUSES.includes(readStatus)) {
    return { error: "Invalid request." };
  }
  const { error } = await supabase
    .from("papers")
    .update({ read_status: readStatus })
    .eq("id", paperId);
  if (error) return { error: error.message };
  revalidatePath(`/papers/${paperId}`);
  revalidatePath("/library");
  return { success: "Saved." };
}

export async function saveNote(paperId: string, note: string): Promise<ActionState> {
  const { supabase, userId } = await getUserClient();
  if (!userId) return { error: "You are signed out. Sign in and try again." };
  if (!UUID.test(paperId)) return { error: "Invalid request." };
  const trimmed = note.trim();
  if (trimmed.length > 5000) return { error: "Keep the note under 5000 characters." };
  const { error } = await supabase
    .from("papers")
    .update({ note: trimmed || null })
    .eq("id", paperId);
  if (error) return { error: error.message };
  revalidatePath(`/papers/${paperId}`);
  return { success: "Note saved." };
}
