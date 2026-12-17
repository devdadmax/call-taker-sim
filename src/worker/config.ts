import type { TokenPrices } from "../core/usage";
import type { AppEnv } from "./env";

export interface AppConfig {
  /**
   * Model calls are off unless ALLOW_MODEL_CALLS is exactly "true". While off,
   * the caller is scripted, review is skipped and the API key is never read,
   * whatever CALLER_PROVIDER, REVIEW_PROVIDER and ANTHROPIC_API_KEY say.
   */
  modelCallsAllowed: boolean;
  callerProvider: "scripted" | "anthropic";
  reviewProvider: "none" | "anthropic";
  anthropic: {
    apiKey: string | undefined;
    model: string;
    reviewModel: string;
    refusalFallback: boolean;
  };
  prices: TokenPrices;
  dailyBudgetMicros: number;
  visitorDailyCap: number;
  visitorSalt: string;
}

function number(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function readConfig(env: AppEnv): AppConfig {
  const modelCallsAllowed = env.ALLOW_MODEL_CALLS === "true";
  return {
    modelCallsAllowed,
    callerProvider:
      modelCallsAllowed && env.CALLER_PROVIDER === "anthropic" ? "anthropic" : "scripted",
    reviewProvider: modelCallsAllowed && env.REVIEW_PROVIDER === "anthropic" ? "anthropic" : "none",
    anthropic: {
      apiKey: (modelCallsAllowed && env.ANTHROPIC_API_KEY) || undefined,
      model: env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
      reviewModel: env.ANTHROPIC_REVIEW_MODEL || env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
      refusalFallback: env.ANTHROPIC_REFUSAL_FALLBACK !== "off",
    },
    prices: {
      inputUsdPerMTok: number(env.LLM_INPUT_USD_PER_MTOK, 2),
      outputUsdPerMTok: number(env.LLM_OUTPUT_USD_PER_MTOK, 10),
    },
    dailyBudgetMicros: Math.round(number(env.DAILY_LLM_BUDGET_USD, 0) * 1_000_000),
    visitorDailyCap: Math.floor(number(env.VISITOR_DAILY_CALL_CAP, 20)),
    visitorSalt: env.VISITOR_HASH_SALT ?? "call-taker-sim",
  };
}

export interface CallerChoice {
  provider: "scripted" | "anthropic";
  /** Shown to the trainee when the model caller was wanted but is not being used. */
  notice: string | null;
}

/**
 * Decides which caller a new call gets. The model caller is used only when
 * model calls are allowed, it is configured, has a key, and today's estimated
 * spend is under budget;
 * otherwise the call quietly runs on the scripted caller instead of failing.
 */
export function chooseCaller(config: AppConfig, spentTodayMicros: number): CallerChoice {
  if (config.callerProvider === "scripted") return { provider: "scripted", notice: null };
  if (!config.anthropic.apiKey) {
    return {
      provider: "scripted",
      notice: "The live caller is not configured, so this call uses the scripted caller.",
    };
  }
  if (spentTodayMicros >= config.dailyBudgetMicros) {
    return {
      provider: "scripted",
      notice:
        "Today's budget for the live caller is used up, so this call uses the scripted caller.",
    };
  }
  return { provider: "anthropic", notice: null };
}

export function canUseModelReview(config: AppConfig, spentTodayMicros: number): boolean {
  return (
    config.reviewProvider === "anthropic" &&
    Boolean(config.anthropic.apiKey) &&
    spentTodayMicros < config.dailyBudgetMicros
  );
}
