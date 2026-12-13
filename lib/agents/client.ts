import Anthropic from "@anthropic-ai/sdk";

// One Anthropic client per process. Reads ANTHROPIC_API_KEY from the
// environment; the key is server-side only.
let client: Anthropic | null = null;

export function getAnthropic(): Anthropic {
  client ??= new Anthropic();
  return client;
}

// Total tokens a request used: input (cached or not) plus output.
export function totalTokens(usage: {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}): number {
  return (
    usage.input_tokens +
    usage.output_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0)
  );
}
