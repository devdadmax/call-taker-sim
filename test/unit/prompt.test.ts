import { describe, expect, it } from "vitest";
import { buildCallerSystemPrompt } from "../../src/core/caller/prompt";
import { allScenarios, scenario } from "./helpers";

describe("buildCallerSystemPrompt", () => {
  it.each(allScenarios().map((s) => [s.id, s] as const))("%s: includes every fact", (_id, s) => {
    const prompt = buildCallerSystemPrompt(s);
    expect(prompt).toContain(s.facts.location.address);
    expect(prompt).toContain(s.facts.callback);
    expect(prompt).toContain(s.caller.name);
    expect(prompt).toContain(s.situation);
  });

  it("is stable across calls so prompt caching can hit", () => {
    expect(buildCallerSystemPrompt(scenario("kitchen-fire"))).toBe(
      buildCallerSystemPrompt(scenario("kitchen-fire")),
    );
  });

  it("contains the in-character and no-coaching rules", () => {
    const prompt = buildCallerSystemPrompt(scenario("loud-party"));
    expect(prompt).toMatch(/Stay in character/);
    expect(prompt).toMatch(/Never coach/);
    expect(prompt).toMatch(/Never contradict the facts/);
  });

  it("does not leak the rubric to the caller", () => {
    const s = scenario("cardiac-arrest");
    const prompt = buildCallerSystemPrompt(s);
    for (const item of s.rubric.review) expect(prompt).not.toContain(item.guidance);
    for (const item of s.rubric.instructions) expect(prompt).not.toContain(item.label);
  });
});
