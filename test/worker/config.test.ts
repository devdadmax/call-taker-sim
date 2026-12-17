import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { canUseModelReview, chooseCaller, readConfig } from "../../src/worker/config";

function config(overrides: Record<string, string | undefined>) {
  return readConfig({ ...env, ...overrides });
}

describe("readConfig", () => {
  it("defaults to the scripted caller, no model review and no model budget", () => {
    const c = config({});
    expect(c.modelCallsAllowed).toBe(false);
    expect(c.callerProvider).toBe("scripted");
    expect(c.reviewProvider).toBe("none");
    expect(c.anthropic.model).toBe("claude-sonnet-5-5");
    expect(c.dailyBudgetMicros).toBe(0);
  });

  it("treats a missing budget as zero", () => {
    expect(config({ DAILY_LLM_BUDGET_USD: undefined }).dailyBudgetMicros).toBe(0);
  });

  it("falls back to defaults for unparseable numbers", () => {
    expect(config({ VISITOR_DAILY_CALL_CAP: "lots" }).visitorDailyCap).toBe(20);
  });
});

describe("model call lock", () => {
  const wantsModel = {
    CALLER_PROVIDER: "anthropic",
    REVIEW_PROVIDER: "anthropic",
    ANTHROPIC_API_KEY: "k",
    DAILY_LLM_BUDGET_USD: "100",
  };

  it.each([undefined, "", "false", "1", "yes", "TRUE", " true"])(
    "keeps every model path off when ALLOW_MODEL_CALLS is %j, even with a key",
    (allow) => {
      const c = config({ ...wantsModel, ALLOW_MODEL_CALLS: allow });
      expect(c.modelCallsAllowed).toBe(false);
      expect(c.callerProvider).toBe("scripted");
      expect(c.reviewProvider).toBe("none");
      expect(c.anthropic.apiKey).toBeUndefined();
      expect(chooseCaller(c, 0)).toEqual({ provider: "scripted", notice: null });
      expect(canUseModelReview(c, 0)).toBe(false);
    },
  );

  it("allows the model caller and review only with ALLOW_MODEL_CALLS=true", () => {
    const c = config({ ...wantsModel, ALLOW_MODEL_CALLS: "true" });
    expect(c.anthropic.apiKey).toBe("k");
    expect(chooseCaller(c, 0).provider).toBe("anthropic");
    expect(canUseModelReview(c, 0)).toBe(true);
  });

  it("still needs a budget above zero once allowed", () => {
    const c = config({ ...wantsModel, ALLOW_MODEL_CALLS: "true", DAILY_LLM_BUDGET_USD: "0" });
    expect(chooseCaller(c, 0).provider).toBe("scripted");
    expect(canUseModelReview(c, 0)).toBe(false);
  });
});

describe("chooseCaller", () => {
  it("uses the scripted caller when configured", () => {
    expect(chooseCaller(config({}), 0)).toEqual({ provider: "scripted", notice: null });
  });

  it("falls back to scripted when the model caller has no key", () => {
    const choice = chooseCaller(
      config({ ALLOW_MODEL_CALLS: "true", CALLER_PROVIDER: "anthropic" }),
      0,
    );
    expect(choice.provider).toBe("scripted");
    expect(choice.notice).toMatch(/not configured/);
  });

  it("uses the model caller under budget and falls back once the budget is spent", () => {
    const c = config({
      ALLOW_MODEL_CALLS: "true",
      CALLER_PROVIDER: "anthropic",
      ANTHROPIC_API_KEY: "k",
      DAILY_LLM_BUDGET_USD: "1",
    });
    expect(chooseCaller(c, 999_999)).toEqual({ provider: "anthropic", notice: null });
    const over = chooseCaller(c, 1_000_000);
    expect(over.provider).toBe("scripted");
    expect(over.notice).toMatch(/budget/);
  });

  it("only allows model review when configured, keyed and under budget", () => {
    const c = config({
      ALLOW_MODEL_CALLS: "true",
      REVIEW_PROVIDER: "anthropic",
      ANTHROPIC_API_KEY: "k",
      DAILY_LLM_BUDGET_USD: "1",
    });
    expect(canUseModelReview(c, 0)).toBe(true);
    expect(canUseModelReview(c, 2_000_000)).toBe(false);
    expect(
      canUseModelReview(config({ ALLOW_MODEL_CALLS: "true", REVIEW_PROVIDER: "anthropic" }), 0),
    ).toBe(false);
  });
});
