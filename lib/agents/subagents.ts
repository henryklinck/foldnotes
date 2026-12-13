import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { getAnthropic, totalTokens } from "./client";
import {
  SUBAGENT_EFFORT,
  SUBAGENT_MAX_TOKENS,
  SUBAGENT_MODEL,
} from "./config";
import {
  EVIDENCE_REVIEWER_SYSTEM_PROMPT,
  EXTRACTOR_INSTRUCTION,
  EXTRACTOR_SYSTEM_PROMPT,
  evidenceReviewerInstruction,
} from "./prompts";
import {
  EvidenceReviewSchema,
  ExtractionSchema,
  type EvidenceReview,
  type Extraction,
  type KeyClaim,
} from "./schemas";

export type SubagentResult<T> =
  | { ok: true; data: T; tokens: number }
  | { ok: false; error: string; tokens: number };

// Runs one subagent: a fresh context holding only its system prompt, the PDF
// as a document block and a short instruction. Subagents have no tools, so
// nothing written inside a paper can make them act. The reply must be JSON
// that passes the Zod schema; anything else comes back as an error for the
// manager to handle.
async function runSubagent<T>(options: {
  system: string;
  instruction: string;
  pdfBase64: string;
  schema: z.ZodType<T>;
}): Promise<SubagentResult<T>> {
  let response: Anthropic.Message;
  try {
    response = await getAnthropic().messages.create({
      model: SUBAGENT_MODEL,
      max_tokens: SUBAGENT_MAX_TOKENS,
      system: options.system,
      output_config: {
        effort: SUBAGENT_EFFORT,
        format: zodOutputFormat(options.schema),
      },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: {
                type: "base64",
                media_type: "application/pdf",
                data: options.pdfBase64,
              },
              // Lets repeated runs on the same paper reuse the parsed PDF.
              cache_control: { type: "ephemeral" },
            },
            { type: "text", text: options.instruction },
          ],
        },
      ],
    });
  } catch (error: unknown) {
    if (error instanceof Anthropic.BadRequestError) {
      return {
        ok: false,
        error: `The model API rejected the request (the PDF may be too long or unreadable): ${error.message}`,
        tokens: 0,
      };
    }
    if (error instanceof Anthropic.RateLimitError) {
      return { ok: false, error: "The model API is rate limited. Try again in a minute.", tokens: 0 };
    }
    if (error instanceof Anthropic.APIError) {
      return { ok: false, error: `Model API error ${error.status ?? ""}: ${error.message}`, tokens: 0 };
    }
    throw error;
  }

  const tokens = totalTokens(response.usage);
  if (response.stop_reason === "refusal") {
    return { ok: false, error: "The model declined to process this document.", tokens };
  }
  if (response.stop_reason === "max_tokens") {
    return { ok: false, error: "The reply was cut off before the JSON was complete.", tokens };
  }

  const text = response.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");

  if (process.env.DEBUG_AGENTS) console.error(text);

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "The reply was not valid JSON.", tokens };
  }

  const parsed = options.schema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      error: `The reply failed schema validation: ${z.prettifyError(parsed.error)}`,
      tokens,
    };
  }
  return { ok: true, data: parsed.data, tokens };
}

// Extractor: sees the paper only.
export function runExtractor(pdfBase64: string): Promise<SubagentResult<Extraction>> {
  return runSubagent({
    system: EXTRACTOR_SYSTEM_PROMPT,
    instruction: EXTRACTOR_INSTRUCTION,
    pdfBase64,
    schema: ExtractionSchema,
  });
}

// Evidence reviewer: sees the paper and the extractor's claims, and nothing
// else. It never receives the user's research focus, so relevance to the
// user cannot bias the evidence grade.
export function runEvidenceReview(
  pdfBase64: string,
  claims: KeyClaim[],
): Promise<SubagentResult<EvidenceReview>> {
  return runSubagent({
    system: EVIDENCE_REVIEWER_SYSTEM_PROMPT,
    instruction: evidenceReviewerInstruction(JSON.stringify(claims, null, 2)),
    pdfBase64,
    schema: EvidenceReviewSchema,
  });
}
