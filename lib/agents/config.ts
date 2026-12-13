// Every model and limit the agents use, in one place.
// Model IDs checked against the Anthropic Models API on 2026-12-12.

// The manager decides what to call, writes the relevance note and the brief.
export const MANAGER_MODEL = "claude-opus-5-5";
// The extractor and evidence reviewer read the whole PDF, so they use the
// fastest and cheapest current model.
export const SUBAGENT_MODEL = "claude-haiku-5-5";

// The manager loop stops after this many tool calls.
export const MANAGER_STEP_CAP = 8;
// After a failed subagent call the manager may call that subagent once more.
export const SUBAGENT_RETRY_LIMIT = 1;

// Output limits per request. Thinking counts towards these.
export const MANAGER_MAX_TOKENS = 16000;
export const SUBAGENT_MAX_TOKENS = 16000;

// How hard each model thinks: "low" | "medium" | "high" | "xhigh" | "max".
export const MANAGER_EFFORT = "medium" as const;
export const SUBAGENT_EFFORT = "medium" as const;

// Review runs a user can start per 24 hours, retries included.
export const DAILY_RUN_CAP = 10;
