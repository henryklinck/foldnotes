"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { DAILY_PAPER_CAP, PAPERS_BUCKET } from "@/lib/config";
import { fetchPaperTitle, parsePaperLink } from "@/lib/paper-links";
import { getUserClient } from "@/lib/supabase/user";
import type { ActionState } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Each review run costs money, so a user can add a limited number of papers
// per 24 hours. Returns an error message when the cap is reached.
async function checkDailyCap(supabase: SupabaseClient): Promise<string | null> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await supabase
    .from("papers")
    .select("id", { count: "exact", head: true })
    .gte("created_at", since);
  if (error) return error.message;
  if ((count ?? 0) >= DAILY_PAPER_CAP) {
    return `Daily limit reached: you can add ${DAILY_PAPER_CAP} papers per 24 hours.`;
  }
  return null;
}

export async function addPaperFromLink(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, userId } = await getUserClient();
  if (!userId) return { error: "You are signed out. Sign in and try again." };

  const link = parsePaperLink(String(formData.get("url") ?? ""));
  if (!link) {
    return {
      error:
        "Paste an arXiv or bioRxiv link, for example https://arxiv.org/abs/2308.09639.",
    };
  }

  const { data: existing, error: existingError } = await supabase
    .from("papers")
    .select("id")
    .eq("source_url", link.canonicalUrl)
    .limit(1);
  if (existingError) return { error: existingError.message };
  if (existing.length > 0) {
    return { error: "This paper is already in your library." };
  }

  const capError = await checkDailyCap(supabase);
  if (capError) return { error: capError };

  const title = await fetchPaperTitle(link);
  const { data: inserted, error } = await supabase
    .from("papers")
    .insert({ user_id: userId, title, source_url: link.canonicalUrl })
    .select("id")
    .single<{ id: string }>();
  if (error) return { error: error.message };

  revalidatePath("/library");
  return { success: `Added "${title}". The review has started.`, paperId: inserted.id };
}

// Called after the browser has uploaded the PDF straight to Storage at
// <user_id>/<paper_id>.pdf. Creates the matching row in `papers`.
export async function addUploadedPaper(
  paperId: string,
  fileName: string,
): Promise<ActionState> {
  const { supabase, userId } = await getUserClient();
  if (!userId) return { error: "You are signed out. Sign in and try again." };
  if (!UUID.test(paperId)) return { error: "Invalid paper id." };

  const objectName = `${paperId}.pdf`;
  const storagePath = `${userId}/${objectName}`;
  const bucket = supabase.storage.from(PAPERS_BUCKET);

  const { data: files, error: listError } = await bucket.list(userId, {
    search: objectName,
  });
  if (listError) return { error: listError.message };
  if (!files.some((file) => file.name === objectName)) {
    return { error: "The upload did not arrive. Try again." };
  }

  const capError = await checkDailyCap(supabase);
  if (capError) {
    await bucket.remove([storagePath]);
    return { error: capError };
  }

  const title =
    fileName
      .replace(/\.pdf$/i, "")
      .replace(/[_\s]+/g, " ")
      .trim()
      .slice(0, 200) || "Untitled paper";

  const { error } = await supabase.from("papers").insert({
    id: paperId,
    user_id: userId,
    title,
    storage_path: storagePath,
  });
  if (error) {
    await bucket.remove([storagePath]);
    return { error: error.message };
  }

  revalidatePath("/library");
  return { success: `Added "${title}". The review has started.`, paperId };
}
