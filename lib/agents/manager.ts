import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { getAnthropic, totalTokens } from "./client";
import {
  MANAGER_EFFORT,
  MANAGER_MAX_TOKENS,
  MANAGER_MODEL,
  MANAGER_STEP_CAP,
  SUBAGENT_RETRY_LIMIT,
} from "./config";
import { MANAGER_SYSTEM_PROMPT, managerKickoff } from "./prompts";
import {
  KeyClaimSchema,
  evidenceScore,
  type EvidenceReview,
  type Extraction,
} from "./schemas";
import { runEvidenceReview, runExtractor } from "./subagents";

// ---------- What the manager needs from the outside world ----------

export type ReviewToSave = {
  extraction: Extraction;
  evidence: EvidenceReview | null;
  evidence_yes: number | null;
  evidence_applicable: number | null;
  relevance_score: number | null;
  relevance_note: string;
  brief: string;
};

export type StepStatus = "running" | "ok" | "error";

export type ManagerDeps = {
  paper: { id: string; title: string; source: string };
  pdfBase64: string;
  // Stop starting new model calls after this time (ms since epoch).
  deadline: number;
  getResearchFocus: () => Promise<{ description: string; keywords: string[] } | null>;
  listLibrary: () => Promise<{ title: string; task_type: string | null }[]>;
  saveReview: (review: ReviewToSave) => Promise<void>;
  // Trace: one row in agent_steps per tool call.
  startStep: (agent: string, tool: string, summary: string) => Promise<number | null>;
  finishStep: (
    id: number | null,
    update: { status: StepStatus; summary: string; duration_ms: number; tokens: number },
  ) => Promise<void>;
};

export type ManagerOutcome =
  | { status: "done" }
  | { status: "rejected"; reason: string }
  | { status: "failed"; error: string };

// ---------- Tool definitions ----------

const SaveReviewInput = z.object({
  relevance_score: z.number().int().min(1).max(5).nullable(),
  relevance_note: z.string().min(1),
  brief: z.string().min(1),
});
const RejectUploadInput = z.object({ reason: z.string().min(1) });
const PaperIdInput = z.object({ paper_id: z.string() });
const EvidenceReviewInput = z.object({
  paper_id: z.string(),
  claims: z.array(KeyClaimSchema).min(1).max(5),
});

const PAPER_ID_PROPERTY = {
  type: "string",
  description: "The paper_id given in the document block. No other id is accepted.",
} as const;

// strict: true makes the API guarantee the inputs match these schemas; the
// Zod schemas above check them again, including limits JSON Schema cannot express.
const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "run_extractor",
    description:
      "Delegate to the extractor subagent. It reads the paper in a fresh context and returns JSON: whether the document is a research paper, title, task type, model family, datasets, metrics with values, baselines, wet-lab validation, and 3 to 5 key claims each with a supporting quote and page. Call this first. On an error you may call it once more.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { paper_id: PAPER_ID_PROPERTY },
      required: ["paper_id"],
      additionalProperties: false,
    },
  },
  {
    name: "run_evidence_review",
    description:
      "Delegate to the evidence reviewer subagent. It reads the paper and the claims you pass, in a fresh context, and returns JSON: a verdict (Yes, Partial, No or NA), a quote and reasoning for each of seven rubric items, plus limitations the authors did not state. It must stay blind to the researcher: pass the extractor's key_claims unchanged and nothing else. Call it after run_extractor has succeeded. On an error you may call it once more.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        paper_id: PAPER_ID_PROPERTY,
        claims: {
          type: "array",
          description: "The key_claims array returned by run_extractor, unchanged.",
          items: {
            type: "object",
            properties: {
              claim: { type: "string" },
              quote: { type: "string" },
              page: { type: "integer" },
            },
            required: ["claim", "quote", "page"],
            additionalProperties: false,
          },
        },
      },
      required: ["paper_id", "claims"],
      additionalProperties: false,
    },
  },
  {
    name: "get_research_focus",
    description:
      "Return the researcher's current research focus: a few sentences they wrote about their project, plus optional keywords. Returns a message saying no focus is set if they have not written one. Needed to score relevance.",
    strict: true,
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    name: "list_library",
    description:
      "Return the titles and task types of the other papers already in the researcher's library, so the brief can point out overlap with something they have already added.",
    strict: true,
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    name: "reject_upload",
    description:
      "End the run without a review because the document is not a research paper (for example a receipt, a slide deck or a form). The reason is shown to the researcher.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        reason: {
          type: "string",
          description: "One sentence saying what the document is and why it was not reviewed.",
        },
      },
      required: ["reason"],
      additionalProperties: false,
    },
  },
  {
    name: "save_review",
    description:
      "Store the finished review and end the run. This is the only tool that writes to the database. The extraction and evidence review are attached automatically from the subagents' validated output; you supply the parts you wrote. Requires a successful run_extractor on a research paper.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        relevance_score: {
          anyOf: [{ type: "integer", enum: [1, 2, 3, 4, 5] }, { type: "null" }],
          description: "Relevance to the research focus, 1 (unrelated) to 5 (read this week). null when no focus is set.",
        },
        relevance_note: {
          type: "string",
          description: "Two to four sentences explaining the score, addressed to the researcher as 'you'.",
        },
        brief: {
          type: "string",
          description: "Three to five sentences: what was built or shown, how strong the evidence is, and what it means for the researcher.",
        },
      },
      required: ["relevance_score", "relevance_note", "brief"],
      additionalProperties: false,
    },
  },
];

// Which agent does the work for a tool call; shown in the trace.
const AGENT_FOR_TOOL: Record<string, string> = {
  run_extractor: "extractor",
  run_evidence_review: "evidence_reviewer",
};

// ---------- The loop ----------

type ToolOutcome = {
  content: string; // what the manager sees as the tool result
  isError: boolean;
  summary: string; // one line for the trace
  tokens: number; // tokens the tool itself spent (subagent calls)
  end?: ManagerOutcome; // set by the two tools that end the run
};

function fail(message: string, tokens = 0): ToolOutcome {
  return { content: message, isError: true, summary: message, tokens };
}

export async function runManager(deps: ManagerDeps): Promise<ManagerOutcome> {
  const client = getAnthropic();
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    { role: "user", content: managerKickoff(deps.paper) },
  ];

  // Run state the tools share. The manager never retypes subagent output:
  // save_review stores exactly what was validated here.
  let extraction: Extraction | null = null;
  let evidence: EvidenceReview | null = null;
  const subagentCalls: Record<string, number> = {};
  let toolCalls = 0;

  async function executeTool(name: string, input: unknown): Promise<ToolOutcome> {
    switch (name) {
      case "run_extractor":
      case "run_evidence_review": {
        subagentCalls[name] = (subagentCalls[name] ?? 0) + 1;
        if (subagentCalls[name] > 1 + SUBAGENT_RETRY_LIMIT) {
          return fail(`${name} has already been retried; it cannot be called again in this run.`);
        }
        if (name === "run_extractor") {
          const parsed = PaperIdInput.safeParse(input);
          if (!parsed.success || parsed.data.paper_id !== deps.paper.id) {
            return fail("Invalid input: paper_id must be the id of the document under review.");
          }
          const result = await runExtractor(deps.pdfBase64);
          if (!result.ok) return fail(result.error, result.tokens);
          extraction = result.data;
          return {
            content: JSON.stringify(result.data),
            isError: false,
            summary: result.data.is_research_paper
              ? `${result.data.task_type.replaceAll("_", " ")}; ${result.data.key_claims.length} key claims`
              : `Not a research paper: ${result.data.document_description}`,
            tokens: result.tokens,
          };
        }
        const parsed = EvidenceReviewInput.safeParse(input);
        if (!parsed.success || parsed.data.paper_id !== deps.paper.id) {
          return fail(
            parsed.success
              ? "Invalid input: paper_id must be the id of the document under review."
              : `Invalid input: ${z.prettifyError(parsed.error)}`,
          );
        }
        if (!extraction) return fail("Call run_extractor successfully before run_evidence_review.");
        const result = await runEvidenceReview(deps.pdfBase64, parsed.data.claims);
        if (!result.ok) return fail(result.error, result.tokens);
        evidence = result.data;
        const score = evidenceScore(result.data);
        return {
          content: JSON.stringify({ ...result.data, evidence_strength: `${score.yes}/${score.applicable}` }),
          isError: false,
          summary: `Evidence strength ${score.yes}/${score.applicable}`,
          tokens: result.tokens,
        };
      }

      case "get_research_focus": {
        const focus = await deps.getResearchFocus();
        return {
          content: focus ? JSON.stringify(focus) : "The researcher has not set a research focus.",
          isError: false,
          summary: focus ? "Research focus loaded" : "No research focus set",
          tokens: 0,
        };
      }

      case "list_library": {
        const papers = await deps.listLibrary();
        return {
          content: papers.length > 0 ? JSON.stringify(papers) : "The library has no other papers.",
          isError: false,
          summary: `${papers.length} other paper${papers.length === 1 ? "" : "s"} in the library`,
          tokens: 0,
        };
      }

      case "reject_upload": {
        const parsed = RejectUploadInput.safeParse(input);
        if (!parsed.success) return fail(`Invalid input: ${z.prettifyError(parsed.error)}`);
        const reason = parsed.data.reason.slice(0, 500);
        return {
          content: "Upload rejected.",
          isError: false,
          summary: reason,
          tokens: 0,
          end: { status: "rejected", reason },
        };
      }

      case "save_review": {
        const parsed = SaveReviewInput.safeParse(input);
        if (!parsed.success) return fail(`Invalid input: ${z.prettifyError(parsed.error)}`);
        // Narrowing is lost across the closure, so read the state into locals.
        const currentExtraction = extraction as Extraction | null;
        const currentEvidence = evidence as EvidenceReview | null;
        if (!currentExtraction) return fail("There is no extraction to save. Call run_extractor first.");
        if (!currentExtraction.is_research_paper) {
          return fail("The extractor says this is not a research paper. Use reject_upload instead.");
        }
        const score = currentEvidence ? evidenceScore(currentEvidence) : null;
        await deps.saveReview({
          extraction: currentExtraction,
          evidence: currentEvidence,
          evidence_yes: score?.yes ?? null,
          evidence_applicable: score?.applicable ?? null,
          ...parsed.data,
        });
        return {
          content: "Review saved.",
          isError: false,
          summary:
            `Saved: relevance ${parsed.data.relevance_score ?? "not scored"}` +
            (score ? `, evidence ${score.yes}/${score.applicable}` : ", evidence review skipped"),
          tokens: 0,
          end: { status: "done" },
        };
      }

      default:
        return fail(`Unknown tool: ${name}`);
    }
  }

  while (true) {
    if (Date.now() > deps.deadline) {
      return { status: "failed", error: "The run ran out of time before the review was saved." };
    }

    const response = await client.beta.messages.create({
      model: MANAGER_MODEL,
      max_tokens: MANAGER_MAX_TOKENS,
      system: MANAGER_SYSTEM_PROMPT,
      tools: TOOLS,
      messages,
      output_config: { effort: MANAGER_EFFORT },
      // If a safety classifier declines the request, the API retries it on a
      // fallback model inside the same call instead of failing the run.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    const turnTokens = totalTokens(response.usage);

    if (response.stop_reason === "refusal") {
      return { status: "failed", error: "The manager model declined to continue with this document." };
    }
    if (response.stop_reason === "max_tokens") {
      return { status: "failed", error: "The manager's reply was cut off." };
    }

    const toolUses = response.content.filter(
      (block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use",
    );
    if (toolUses.length === 0) {
      // The manager stopped without saving or rejecting; its text says why.
      const text = response.content
        .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
        .map((block) => block.text)
        .join(" ")
        .trim();
      return {
        status: "failed",
        error: text.slice(0, 500) || "The manager stopped without saving a review.",
      };
    }

    // Keep the whole assistant turn, thinking blocks included.
    messages.push({ role: "assistant", content: response.content });

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    let end: ManagerOutcome | undefined;
    let capReached = false;

    for (const [index, toolUse] of toolUses.entries()) {
      if (end || toolCalls >= MANAGER_STEP_CAP) {
        capReached ||= !end;
        results.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: end ? "The run has already ended." : "Step cap reached; this call was not run.",
          is_error: true,
        });
        continue;
      }
      toolCalls++;

      const agent = AGENT_FOR_TOOL[toolUse.name] ?? "manager";
      const startedAt = Date.now();
      const stepId = await deps.startStep(agent, toolUse.name, "Running");
      let outcome: ToolOutcome;
      try {
        outcome = await executeTool(toolUse.name, toolUse.input);
      } catch (error: unknown) {
        outcome = fail(error instanceof Error ? error.message : "The tool failed unexpectedly.");
      }
      await deps.finishStep(stepId, {
        status: outcome.isError ? "error" : "ok",
        summary: outcome.summary.slice(0, 500),
        duration_ms: Date.now() - startedAt,
        // The manager's own tokens for this turn are counted on its first call.
        tokens: outcome.tokens + (index === 0 ? turnTokens : 0),
      });

      results.push({
        type: "tool_result",
        tool_use_id: toolUse.id,
        content: outcome.content,
        is_error: outcome.isError,
      });
      end = outcome.end;
    }

    if (end) return end;
    if (capReached || toolCalls >= MANAGER_STEP_CAP) {
      return {
        status: "failed",
        error: `The manager used all ${MANAGER_STEP_CAP} tool calls without saving a review.`,
      };
    }
    messages.push({ role: "user", content: results });
  }
}
