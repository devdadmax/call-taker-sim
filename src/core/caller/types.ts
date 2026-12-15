import type { Scenario } from "../scenario";
import type { Turn } from "../transcript";
import type { LlmUsage } from "../usage";

/** Opaque per-call memory a provider can carry between turns. Must be JSON-serializable. */
export interface CallerState {
  counts: Record<string, number>;
  locationVerified: boolean;
}

export function initialCallerState(): CallerState {
  return { counts: {}, locationVerified: false };
}

export interface CallerTurnInput {
  scenario: Scenario;
  /** Full transcript so far. The last turn is the trainee message being answered. */
  transcript: readonly Turn[];
  state: CallerState;
}

export interface CallerReply {
  text: string;
  state: CallerState;
  usage?: LlmUsage;
  /** True when the model declined to answer. The guard substitutes an in-character line. */
  refused?: boolean;
}

/**
 * Anything that can play the caller. The scripted caller is the default and is
 * what every test runs against; model-backed callers sit behind the same shape
 * so the Durable Object, the guard and the scorecard do not care which is used.
 */
export interface CallerProvider {
  readonly name: string;
  readonly model?: string;
  reply(input: CallerTurnInput): Promise<CallerReply>;
}
