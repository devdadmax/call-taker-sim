import { classify, containsAllTokens, INTENTS, type Intent } from "../intents";
import type { CallerProvider, CallerReply, CallerTurnInput } from "./types";

/** At most this many answers are combined into one reply, like a person answering two questions at once. */
const MAX_PARTS = 2;

function pick(lines: readonly string[], count: number): string {
  // Advance through the list and stay on the last line. This lets a scenario
  // script "refuse, then give in" by listing the refusal first.
  return lines[Math.min(count, lines.length - 1)] ?? "";
}

/**
 * Deterministic caller driven entirely by the scenario script. Same input,
 * same output: this is what tests, CI evals and local development use.
 */
export class ScriptedCaller implements CallerProvider {
  readonly name = "scripted";

  async reply({ scenario, transcript, state }: CallerTurnInput): Promise<CallerReply> {
    const last = transcript.at(-1);
    const message = last?.speaker === "trainee" ? last.text : "";
    const counts = { ...state.counts };
    let locationVerified = state.locationVerified;
    const parts: string[] = [];

    const bump = (key: string): number => {
      const n = counts[key] ?? 0;
      counts[key] = n + 1;
      return n;
    };

    const reaction = scenario.script.reactions.find((r) =>
      r.patterns.some((p) => new RegExp(p, "i").test(message)),
    );
    if (reaction) parts.push(pick(reaction.lines, bump(`reaction:${reaction.id}`)));

    const intents = new Set<Intent>(classify(message));
    if (containsAllTokens(message, scenario.facts.location.matchTokens)) {
      intents.add("verifyLocation");
    }
    if (intents.has("verifyLocation") || (intents.has("location") && locationVerified)) {
      intents.delete("location");
      intents.add("verifyLocation");
    }

    for (const intent of INTENTS) {
      if (parts.length >= MAX_PARTS) break;
      if (!intents.has(intent)) continue;
      const lines = scenario.script.lines[intent];
      if (!lines) continue;
      parts.push(pick(lines, bump(intent)));
      if (intent === "verifyLocation") locationVerified = true;
    }

    if (parts.length === 0) {
      const fallback = scenario.script.fallback;
      parts.push(fallback[bump("fallback") % fallback.length] ?? "");
    }

    return { text: parts.join(" "), state: { counts, locationVerified } };
  }
}
