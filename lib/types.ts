export type PaperStatus = "queued" | "running" | "done" | "failed" | "rejected";
export type ReadStatus = "to_read" | "read" | "skip";

export type ResearchFocus = {
  user_id: string;
  description: string;
  keywords: string[];
  updated_at: string;
};

export type Paper = {
  id: string;
  user_id: string;
  title: string;
  source_url: string | null;
  storage_path: string | null;
  status: PaperStatus;
  read_status: ReadStatus;
  note: string | null;
  created_at: string;
};

export type ReviewScores = {
  evidence_yes: number | null;
  evidence_applicable: number | null;
  relevance_score: number | null;
  // The stored evidence review; used to count Partial verdicts.
  evidence: unknown;
  // Present in the library query only.
  task_type?: string | null;
  updated_at?: string;
};

export type Review = ReviewScores & {
  paper_id: string;
  extraction: unknown;
  relevance_note: string | null;
  brief: string | null;
  // Code check of each quote against the PDF text; null for older reviews.
  quote_checks: unknown;
  updated_at: string;
};

export type AgentStep = {
  id: number;
  run_id: string;
  agent: string;
  tool: string | null;
  status: "running" | "ok" | "error";
  summary: string | null;
  duration_ms: number | null;
  tokens: number | null;
  created_at: string;
};

export type PaperWithScores = Paper & { reviews: ReviewScores | null };

// Result of a server action, shown in the form that called it.
export type ActionState = {
  error?: string;
  success?: string;
  // Set when a paper was added, so the client can start its review run.
  paperId?: string;
};
