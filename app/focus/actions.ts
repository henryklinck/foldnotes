"use server";

import { revalidatePath } from "next/cache";
import { getUserClient } from "@/lib/supabase/user";
import type { ActionState } from "@/lib/types";

export async function saveResearchFocus(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, userId } = await getUserClient();
  if (!userId) return { error: "You are signed out. Sign in and try again." };

  const description = String(formData.get("description") ?? "").trim();
  if (description.length < 40) {
    return {
      error: "Write a few sentences about your project (at least 40 characters).",
    };
  }
  if (description.length > 4000) {
    return { error: "Keep the description under 4000 characters." };
  }

  const keywords = [
    ...new Set(
      String(formData.get("keywords") ?? "")
        .split(",")
        .map((k) => k.trim().slice(0, 60))
        .filter(Boolean),
    ),
  ].slice(0, 12);

  const { error } = await supabase.from("research_focus").upsert({
    user_id: userId,
    description,
    keywords,
    updated_at: new Date().toISOString(),
  });
  if (error) return { error: error.message };

  revalidatePath("/focus");
  revalidatePath("/library");
  return { success: "Research focus saved." };
}
