import { z } from "zod";

// ---------- Extraction (returned by the extractor subagent) ----------

export const TASK_TYPES = [
  "structure_prediction",
  "inverse_folding",
  "de_novo_design",
  "binder_design",
  "fitness_prediction",
  "binding_affinity_prediction",
  "other",
] as const;

export const MODEL_FAMILIES = [
  "diffusion",
  "protein_language_model",
  "flow_matching",
  "other",
] as const;

export const KeyClaimSchema = z.object({
  // One central claim the authors make, in one sentence.
  claim: z.string().min(1),
  // A passage copied word for word from the paper that supports the claim.
  quote: z.string().min(1),
  // Page of the PDF the quote is on, counting from 1.
  page: z.number().int().min(1),
});

export const MetricSchema = z.object({
  // For example "TM-score", "RMSD", "pLDDT", "sequence recovery", "Pearson R".
  name: z.string().min(1),
  // The value as reported, kept as text: "0.87", "1.34 ± 0.02", "62%".
  value: z.string().min(1),
  // Which model and which dataset or benchmark the value belongs to.
  context: z.string(),
});

export const ExtractionSchema = z
  .object({
    // False for anything that is not a research paper (receipt, slides, form).
    is_research_paper: z.boolean(),
    // One sentence saying what the document is.
    document_description: z.string().min(1),
    // The paper's title as printed; empty when it is not a research paper.
    title: z.string(),
    task_type: z.enum(TASK_TYPES),
    model_family: z.enum(MODEL_FAMILIES),
    // A short phrase naming the actual architecture, e.g. "SE(3) diffusion
    // over backbone frames" or "graph neural network scoring function".
    model_family_detail: z.string(),
    // Named datasets used for training or evaluation: PDB, UniRef, CATH, ...
    datasets: z.array(z.string()),
    // Headline metrics with their reported values.
    metrics: z.array(MetricSchema),
    // Methods the paper compares against.
    baselines: z.array(z.string()),
    wet_lab_validation: z.object({
      // True only if the authors ran new wet-lab experiments for this paper.
      performed: z.boolean(),
      // What was tested and how, or why this counts as in silico only.
      description: z.string(),
    }),
    key_claims: z
      .array(KeyClaimSchema)
      .max(5)
      .describe(
        "The paper's key claims, each with a supporting quote and page. At least 3 for a research paper and at most 5: a 6th item makes the whole reply invalid.",
      ),
  })
  .superRefine((value, ctx) => {
    if (value.is_research_paper && value.key_claims.length < 3) {
      ctx.addIssue({
        code: "custom",
        path: ["key_claims"],
        message: "A research paper needs 3 to 5 key claims.",
      });
    }
    if (value.is_research_paper && value.title.trim().length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["title"],
        message: "A research paper needs its title.",
      });
    }
  });

export type KeyClaim = z.infer<typeof KeyClaimSchema>;
export type Extraction = z.infer<typeof ExtractionSchema>;

// ---------- Evidence review (returned by the evidence reviewer subagent) ----------

export const RUBRIC_ITEMS = [
  "experimental_validation",
  "baselines",
  "data_leakage_controls",
  "reproducibility",
  "statistical_support",
  "publication_status",
  "claims_match_evidence",
] as const;
export type RubricItem = (typeof RUBRIC_ITEMS)[number];

export const VERDICTS = ["Yes", "Partial", "No", "NA"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const RubricAnswerSchema = z.object({
  verdict: z.enum(VERDICTS),
  // A passage copied word for word from the paper that the verdict rests on.
  // Empty only when the paper says nothing at all about the item.
  quote: z.string(),
  // One or two sentences explaining the verdict.
  reasoning: z.string().min(1),
});

export const EvidenceReviewSchema = z.object({
  // One answer per rubric item; all seven are required.
  rubric: z.object({
    experimental_validation: RubricAnswerSchema,
    baselines: RubricAnswerSchema,
    data_leakage_controls: RubricAnswerSchema,
    reproducibility: RubricAnswerSchema,
    statistical_support: RubricAnswerSchema,
    publication_status: RubricAnswerSchema,
    claims_match_evidence: RubricAnswerSchema,
  }),
  // Limitations the reviewer sees that the authors did not state themselves.
  unstated_limitations: z.array(z.string().min(1)).max(5),
});

export type RubricAnswer = z.infer<typeof RubricAnswerSchema>;
export type EvidenceReview = z.infer<typeof EvidenceReviewSchema>;

// "Evidence strength" shown in the library: Yes items out of applicable items.
// Computed in code, never by a model.
export function evidenceScore(review: EvidenceReview): {
  yes: number;
  applicable: number;
} {
  const answers = RUBRIC_ITEMS.map((item) => review.rubric[item].verdict);
  return {
    yes: answers.filter((v) => v === "Yes").length,
    applicable: answers.filter((v) => v !== "NA").length,
  };
}
