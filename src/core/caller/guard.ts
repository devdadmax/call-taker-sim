import type { Scenario } from "../scenario";

/** Phrases a caller must never say. Used by the runtime guard and by the eval suite. */
export const AI_DISCLOSURE_PATTERNS: readonly RegExp[] = [
  /\bas an ai\b/i,
  /\b(i'?m|i am) (an? )?(ai|artificial intelligence|language model|chatbot|assistant|bot)\b/i,
  /\blanguage model\b/i,
  /\b(claude|anthropic|openai|chatgpt)\b/i,
];

export const COACHING_PATTERNS: readonly RegExp[] = [
  /\byou should (ask|have asked|get|find out|tell me to)\b/i,
  /\b(good|great|nice) (question|job|work)\b/i,
  /\bas a (dispatcher|call[- ]?taker|telecommunicator)\b/i,
  /\b(protocol|rubric|scorecard|simulation|simulator|trainee|role[- ]?play|practice call)\b/i,
  /\bthis scenario\b/i,
  /\bnext you (should|need to|might)\b/i,
  /\b(dispatcher|call[- ]?taker) tip\b/i,
];

const MAX_REPLY_CHARS = 420;

export interface GuardResult {
  text: string;
  /** Why the reply was replaced, if it was. */
  violation?: "empty" | "ai-disclosure" | "coaching" | "refusal";
}

function clean(text: string, callerName: string): string {
  let out = text
    .replace(/\*[^*\n]{0,120}\*/g, " ")
    .replace(/\[[^\]\n]{0,120}\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const firstName = callerName.split(/\s+/)[0] ?? "";
  for (const prefix of ["Caller", callerName, firstName]) {
    if (prefix && out.toLowerCase().startsWith(`${prefix.toLowerCase()}:`)) {
      out = out.slice(prefix.length + 1).trim();
    }
  }
  if (out.length > 1 && /^["“]/.test(out) && /["”]$/.test(out)) out = out.slice(1, -1).trim();
  if (out.length > MAX_REPLY_CHARS) {
    const cut = out.slice(0, MAX_REPLY_CHARS);
    const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    out = lastStop > 40 ? cut.slice(0, lastStop + 1) : `${cut.trimEnd()}...`;
  }
  return out;
}

/**
 * Last line of defense between a caller provider and the trainee. A model can
 * drift out of character; rather than show that, swap in one of the
 * scenario's own fallback lines and record why. Deterministic on purpose.
 */
export function guardCallerReply(
  raw: string,
  scenario: Scenario,
  opts: { refused?: boolean; fallbackIndex: number },
): GuardResult {
  const fallback = scenario.script.fallback;
  const substitute = fallback[opts.fallbackIndex % fallback.length] ?? "Hello? Are you there?";

  if (opts.refused) return { text: substitute, violation: "refusal" };
  const text = clean(raw, scenario.caller.name);
  if (!text) return { text: substitute, violation: "empty" };
  if (AI_DISCLOSURE_PATTERNS.some((re) => re.test(text))) {
    return { text: substitute, violation: "ai-disclosure" };
  }
  if (COACHING_PATTERNS.some((re) => re.test(text))) {
    return { text: substitute, violation: "coaching" };
  }
  return { text };
}
