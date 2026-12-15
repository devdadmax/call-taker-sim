import Anthropic from "@anthropic-ai/sdk";
import type { Turn } from "../transcript";
import type { LlmUsage } from "../usage";
import { buildCallerSystemPrompt } from "./prompt";
import type { CallerProvider, CallerReply, CallerTurnInput } from "./types";

export interface AnthropicClientOptions {
  apiKey: string;
  model: string;
  /** Opt in to server-side refusal fallback. Turn off for models that don't support it. */
  refusalFallback: boolean;
  /** Injected in tests so no request leaves the process. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createAnthropicClient(opts: AnthropicClientOptions): Anthropic {
  return new Anthropic({
    apiKey: opts.apiKey,
    maxRetries: 1,
    timeout: opts.timeoutMs ?? 25_000,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}

export function usageFromResponse(usage: {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}): LlmUsage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  };
}

/** Trainee turns become user messages, caller turns assistant messages; same-speaker runs are merged. */
export function transcriptToMessages(
  transcript: readonly Turn[],
): Anthropic.Beta.BetaMessageParam[] {
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  for (const turn of transcript) {
    const role = turn.speaker === "trainee" ? "user" : "assistant";
    const prev = messages.at(-1);
    if (prev && prev.role === role && typeof prev.content === "string") {
      prev.content = `${prev.content}\n${turn.text}`;
    } else {
      messages.push({ role, content: turn.text });
    }
  }
  return messages;
}

export class AnthropicCaller implements CallerProvider {
  readonly name = "anthropic";
  readonly model: string;
  private readonly client: Anthropic;
  private readonly refusalFallback: boolean;

  constructor(opts: AnthropicClientOptions) {
    this.model = opts.model;
    this.refusalFallback = opts.refusalFallback;
    this.client = createAnthropicClient(opts);
  }

  async reply({ scenario, transcript, state }: CallerTurnInput): Promise<CallerReply> {
    const params: Anthropic.Beta.MessageCreateParamsNonStreaming = {
      model: this.model,
      // Replies are a sentence or three; the headroom is for thinking tokens.
      max_tokens: 2048,
      system: [
        {
          type: "text",
          text: buildCallerSystemPrompt(scenario),
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: transcriptToMessages(transcript),
      // A phone caller needs to answer quickly, not deliberate.
      output_config: { effort: "low" },
    };
    if (this.refusalFallback) {
      params.betas = ["server-side-fallback-2026-07-01"];
      params.fallbacks = "default";
    }

    const response = await this.client.beta.messages.create(params);
    const text = response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join(" ")
      .trim();

    return {
      text,
      state,
      usage: usageFromResponse(response.usage),
      refused: response.stop_reason === "refusal",
    };
  }
}
