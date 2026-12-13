import { RUBRIC_ITEMS, type RubricItem, type Verdict } from "@/lib/agents/schemas";
import type { PaperStatus, ReadStatus, ReviewScores } from "@/lib/types";

// Display text shared by the library and the review page.

export const STATUS_LABEL: Record<PaperStatus, string> = {
  queued: "Queued",
  running: "Running",
  done: "Reviewed",
  failed: "Failed",
  rejected: "Not a paper",
};

export const STATUS_VARIANT: Record<
  PaperStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  queued: "outline",
  running: "secondary",
  done: "default",
  failed: "destructive",
  rejected: "destructive",
};

export const READ_LABEL: Record<ReadStatus, string> = {
  to_read: "To read",
  read: "Read",
  skip: "Skip",
};

export const RUBRIC_LABEL: Record<RubricItem, string> = {
  experimental_validation: "Experimental validation",
  baselines: "Baselines",
  data_leakage_controls: "Data leakage controls",
  reproducibility: "Reproducibility",
  statistical_support: "Statistical support",
  publication_status: "Publication status",
  claims_match_evidence: "Claims match evidence",
};

export const RUBRIC_QUESTION: Record<RubricItem, string> = {
  experimental_validation: "Were outputs tested in a wet lab, or is everything in silico?",
  baselines: "Compared against current strong baselines on the same data?",
  data_leakage_controls: "Train and test split by similarity, not at random?",
  reproducibility: "Are code, weights and data released?",
  statistical_support: "Error bars, multiple seeds or enough test cases?",
  publication_status: "Peer reviewed, or a preprint?",
  claims_match_evidence: "Does the abstract claim only what the results show?",
};

// True when the research focus was edited after a review was saved, so the
// review's relevance score was judged against an older focus.
export function focusChangedSince(
  focusUpdatedAt: string | null | undefined,
  reviewUpdatedAt: string | null | undefined,
): boolean {
  if (!focusUpdatedAt || !reviewUpdatedAt) return false;
  return new Date(focusUpdatedAt).getTime() > new Date(reviewUpdatedAt).getTime();
}

export const FOCUS_CHANGED_LABEL = "focus changed since this review";

// "task_type" style values to words: "binder_design" -> "Binder design".
export function humanize(value: string): string {
  const words = value.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Counts verdicts in a stored evidence review without trusting its shape.
export function verdictCounts(evidence: unknown): Record<Verdict, number> | null {
  const rubric = (evidence as { rubric?: Record<string, { verdict?: string }> } | null)?.rubric;
  if (!rubric || typeof rubric !== "object") return null;
  const counts: Record<Verdict, number> = { Yes: 0, Partial: 0, No: 0, NA: 0 };
  for (const item of RUBRIC_ITEMS) {
    const verdict = rubric[item]?.verdict;
    if (verdict === "Yes" || verdict === "Partial" || verdict === "No" || verdict === "NA") {
      counts[verdict]++;
    }
  }
  return counts;
}

// Evidence strength as shown to the user: "1 of 7 Yes · 4 Partial". The
// Partial count is shown so a careful paper with many Partials does not read as 0.
export function evidenceLabel(scores: ReviewScores | null): string | null {
  if (!scores || scores.evidence_applicable == null) return null;
  const base = `${scores.evidence_yes ?? 0} of ${scores.evidence_applicable} Yes`;
  const partial = verdictCounts(scores.evidence)?.Partial ?? 0;
  return partial > 0 ? `${base} · ${partial} Partial` : base;
}
