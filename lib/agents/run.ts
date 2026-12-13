import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DAILY_PAPER_CAP, MAX_PDF_BYTES, PAPERS_BUCKET } from "@/lib/config";
import { parsePaperLink, pdfUrlFor } from "@/lib/paper-links";
import { checkQuotes, countChecks, extractPdfPages, type QuoteChecks } from "@/lib/quote-check";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Paper } from "@/lib/types";
import { DAILY_RUN_CAP } from "./config";
import {
  runManager,
  type ManagerOutcome,
  type ReviewToSave,
  type StepStatus,
} from "./manager";

// Everything around the manager loop: caps, claiming the paper, getting the
// PDF, the agent_steps trace and the paper's status. The agents themselves
// only touch the database through the functions handed to runManager.

// Leave time to record a failure before Vercel stops the function (300 s).
const RUN_BUDGET_MS = 270_000;
// A paper stuck in "running" with no step for this long can be started again.
const STALE_RUN_MS = 6 * 60 * 1000;
const FIRST_STEP_TOOL = "load_paper";

export type StartResult =
  | { ok: true; runId: string; run: () => Promise<void> }
  | { ok: false; status: number; error: string };

// Checks the caps and claims the paper. Returns the run to execute, so the
// API route can answer straight away and do the work after the response.
export async function startReviewRun(paperId: string, userId: string): Promise<StartResult> {
  const admin = createAdminClient();

  const { data: paper, error: paperError } = await admin
    .from("papers")
    .select("*")
    .eq("id", paperId)
    .eq("user_id", userId)
    .maybeSingle<Paper>();
  if (paperError) return { ok: false, status: 500, error: paperError.message };
  if (!paper) return { ok: false, status: 404, error: "Paper not found." };

  // Each run costs money, so the caps are checked again here on the server.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [papersToday, runsToday] = await Promise.all([
    admin
      .from("papers")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", since),
    admin
      .from("agent_steps")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("tool", FIRST_STEP_TOOL)
      .gte("created_at", since),
  ]);
  if (papersToday.error || runsToday.error) {
    return { ok: false, status: 500, error: "Could not check the daily limit." };
  }
  if ((papersToday.count ?? 0) > DAILY_PAPER_CAP) {
    return {
      ok: false,
      status: 429,
      error: `Daily limit reached: ${DAILY_PAPER_CAP} papers per 24 hours.`,
    };
  }
  if ((runsToday.count ?? 0) >= DAILY_RUN_CAP) {
    return {
      ok: false,
      status: 429,
      error: `Daily limit reached: ${DAILY_RUN_CAP} review runs per 24 hours.`,
    };
  }

  // Claim the paper in one statement so two requests cannot both start a run.
  let claimable = ["queued", "failed"];
  if (paper.status === "running") {
    const { data: lastStep } = await admin
      .from("agent_steps")
      .select("created_at")
      .eq("paper_id", paperId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ created_at: string }>();
    const lastActivity = new Date(lastStep?.created_at ?? paper.created_at).getTime();
    if (Date.now() - lastActivity > STALE_RUN_MS) claimable = ["running"];
  }
  const { data: claimed, error: claimError } = await admin
    .from("papers")
    .update({ status: "running" })
    .eq("id", paperId)
    .eq("user_id", userId)
    .in("status", claimable)
    .select("id");
  if (claimError) return { ok: false, status: 500, error: claimError.message };
  if (!claimed || claimed.length === 0) {
    return {
      ok: false,
      status: 409,
      error:
        paper.status === "running"
          ? "A review is already running for this paper."
          : "This paper has already been reviewed.",
    };
  }

  const runId = randomUUID();
  return { ok: true, runId, run: () => executeRun(admin, paper, runId) };
}

async function executeRun(admin: SupabaseClient, paper: Paper, runId: string): Promise<void> {
  const deadline = Date.now() + RUN_BUDGET_MS;

  const startStep = async (agent: string, tool: string, summary: string) => {
    const { data, error } = await admin
      .from("agent_steps")
      .insert({
        paper_id: paper.id,
        user_id: paper.user_id,
        run_id: runId,
        agent,
        tool,
        status: "running" satisfies StepStatus,
        summary,
      })
      .select("id")
      .single<{ id: number }>();
    if (error) console.error("agent_steps insert failed:", error.message);
    return data?.id ?? null;
  };
  const finishStep = async (
    id: number | null,
    update: { status: StepStatus; summary: string; duration_ms: number; tokens: number },
  ) => {
    if (id === null) return;
    const { error } = await admin.from("agent_steps").update(update).eq("id", id);
    if (error) console.error("agent_steps update failed:", error.message);
  };
  const setStatus = async (status: Paper["status"]) => {
    const { error } = await admin.from("papers").update({ status }).eq("id", paper.id);
    if (error) console.error("paper status update failed:", error.message);
  };

  let outcome: ManagerOutcome;
  try {
    // Step 1: get the PDF. Not an agent step, but part of the trace.
    const loadStarted = Date.now();
    const loadStep = await startStep("system", FIRST_STEP_TOOL, "Loading the PDF");
    let pdf: Buffer;
    try {
      pdf = await loadPdf(admin, paper);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Could not load the PDF.";
      await finishStep(loadStep, {
        status: "error",
        summary: message,
        duration_ms: Date.now() - loadStarted,
        tokens: 0,
      });
      await setStatus("failed");
      return;
    }
    await finishStep(loadStep, {
      status: "ok",
      summary: `PDF loaded (${(pdf.length / 1024 / 1024).toFixed(1)} MB)`,
      duration_ms: Date.now() - loadStarted,
      tokens: 0,
    });

    // Step 2: the manager loop.
    outcome = await runManager({
      paper: {
        id: paper.id,
        title: paper.title,
        source: paper.source_url ?? "PDF upload",
      },
      pdfBase64: pdf.toString("base64"),
      deadline,
      startStep,
      finishStep,
      getResearchFocus: async () => {
        const { data, error } = await admin
          .from("research_focus")
          .select("description, keywords")
          .eq("user_id", paper.user_id)
          .maybeSingle<{ description: string; keywords: string[] }>();
        if (error) throw new Error(error.message);
        return data;
      },
      listLibrary: async () => {
        const { data, error } = await admin
          .from("papers")
          .select("title, reviews(extraction)")
          .eq("user_id", paper.user_id)
          .neq("id", paper.id)
          .in("status", ["done", "queued", "running"])
          .order("created_at", { ascending: false })
          .limit(50)
          .returns<{ title: string; reviews: { extraction: { task_type?: string } | null } | null }[]>();
        if (error) throw new Error(error.message);
        return (data ?? []).map((row) => ({
          title: row.title,
          task_type: row.reviews?.extraction?.task_type ?? null,
        }));
      },
      // The one place review data is written.
      saveReview: async (review) => {
        const quote_checks = await verifyQuotes(pdf, review, startStep, finishStep);
        const { error } = await admin.from("reviews").upsert({
          paper_id: paper.id,
          user_id: paper.user_id,
          ...review,
          quote_checks,
          updated_at: new Date().toISOString(),
        });
        if (error) throw new Error(error.message);
        const title = review.extraction.title.trim().slice(0, 500);
        if (title) await admin.from("papers").update({ title }).eq("id", paper.id);
      },
    });
  } catch (error: unknown) {
    console.error("review run failed:", error);
    outcome = {
      status: "failed",
      error: error instanceof Error ? error.message : "The run failed unexpectedly.",
    };
  }

  if (outcome.status === "failed") {
    // Record why the run stopped, so the review page can show it.
    const id = await startStep("manager", "run", outcome.error.slice(0, 500));
    await finishStep(id, {
      status: "error",
      summary: outcome.error.slice(0, 500),
      duration_ms: 0,
      tokens: 0,
    });
  }
  await setStatus(outcome.status);
}

// Code check, no model: is every quote the agents returned present in the
// PDF's text? Logged as its own step in the trace. If the PDF's text cannot be
// read (for example a scanned paper), the review is saved without the check.
async function verifyQuotes(
  pdf: Buffer,
  review: ReviewToSave,
  startStep: (agent: string, tool: string, summary: string) => Promise<number | null>,
  finishStep: (
    id: number | null,
    update: { status: StepStatus; summary: string; duration_ms: number; tokens: number },
  ) => Promise<void>,
): Promise<QuoteChecks | null> {
  const startedAt = Date.now();
  const stepId = await startStep("system", "verify_quotes", "Checking quotes against the PDF text");
  try {
    const pages = await extractPdfPages(pdf);
    if (pages.join("").trim().length < 200) {
      throw new Error("The PDF has no readable text layer, so quotes could not be checked.");
    }
    const checks = checkQuotes(pages, review.extraction, review.evidence);
    const { found, total } = countChecks(checks);
    await finishStep(stepId, {
      status: "ok",
      summary: `${found} of ${total} quotes found in the PDF text`,
      duration_ms: Date.now() - startedAt,
      tokens: 0,
    });
    return checks;
  } catch (error: unknown) {
    await finishStep(stepId, {
      status: "error",
      summary: error instanceof Error ? error.message : "Quotes could not be checked.",
      duration_ms: Date.now() - startedAt,
      tokens: 0,
    });
    return null;
  }
}

// The PDF comes from Storage when it was uploaded or fetched before. For a
// pasted link it is downloaded once and stored at <user_id>/<paper_id>.pdf.
async function loadPdf(admin: SupabaseClient, paper: Paper): Promise<Buffer> {
  const bucket = admin.storage.from(PAPERS_BUCKET);

  if (paper.storage_path) {
    const { data, error } = await bucket.download(paper.storage_path);
    if (error || !data) throw new Error("The stored PDF could not be read.");
    return checkPdf(Buffer.from(await data.arrayBuffer()));
  }

  // The download URL is rebuilt from the parsed link, never taken as typed,
  // so only arxiv.org and biorxiv.org are ever requested.
  const link = paper.source_url ? parsePaperLink(paper.source_url) : null;
  if (!link) throw new Error("This paper has no PDF and no supported link.");
  const siteName = link.source === "arxiv" ? "arXiv" : "bioRxiv";

  let response: Response;
  try {
    response = await fetch(pdfUrlFor(link), {
      signal: AbortSignal.timeout(45_000),
      headers: { accept: "application/pdf" },
    });
  } catch {
    throw new Error(`${siteName} did not respond. Try again, or upload the PDF instead.`);
  }
  if (!response.ok) {
    throw new Error(
      `${siteName} refused the download (HTTP ${response.status}). Upload the PDF instead.`,
    );
  }
  const pdf = checkPdf(Buffer.from(await response.arrayBuffer()), siteName);

  const storagePath = `${paper.user_id}/${paper.id}.pdf`;
  const { error: uploadError } = await bucket.upload(storagePath, pdf, {
    contentType: "application/pdf",
    upsert: true,
  });
  if (!uploadError) {
    await admin.from("papers").update({ storage_path: storagePath }).eq("id", paper.id);
  }
  return pdf;
}

function checkPdf(pdf: Buffer, siteName?: string): Buffer {
  if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new Error(
      siteName
        ? `${siteName} did not return a PDF. Upload the PDF instead.`
        : "The file is not a PDF.",
    );
  }
  if (pdf.length > MAX_PDF_BYTES) throw new Error("The PDF is larger than 20 MB.");
  return pdf;
}
