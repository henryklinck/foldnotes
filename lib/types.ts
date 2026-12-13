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
};

export type PaperWithScores = Paper & { reviews: ReviewScores | null };

// Result of a server action, shown in the form that called it.
export type ActionState = {
  error?: string;
  success?: string;
  // Set when a paper was added, so the client can start its review run.
  paperId?: string;
};
