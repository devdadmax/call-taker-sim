export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface TokenPrices {
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
}

export function emptyUsage(): LlmUsage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}

export function addUsage(a: LlmUsage, b: LlmUsage | undefined): LlmUsage {
  if (!b) return a;
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

/**
 * Estimated cost in millionths of a dollar. Cache writes are billed at 1.25x
 * input and cache reads at 0.1x input. This is an estimate for the spend
 * switch, not an invoice; check current pricing when changing models.
 */
export function estimateCostMicros(usage: LlmUsage, prices: TokenPrices): number {
  const input = usage.inputTokens + usage.cacheWriteTokens * 1.25 + usage.cacheReadTokens * 0.1;
  return Math.round(input * prices.inputUsdPerMTok + usage.outputTokens * prices.outputUsdPerMTok);
}
