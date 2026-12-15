import { describe, expect, it } from "vitest";
import { guardCallerReply } from "../../src/core/caller/guard";
import { scenario } from "./helpers";

const s = scenario("kitchen-fire");

describe("guardCallerReply", () => {
  it("passes an in-character reply through", () => {
    expect(guardCallerReply("It's 2217 Alder Street!", s, { fallbackIndex: 0 })).toEqual({
      text: "It's 2217 Alder Street!",
    });
  });

  it.each([
    ["As an AI, I can't actually be on fire.", "ai-disclosure"],
    ["I'm a language model playing Dana.", "ai-disclosure"],
    ["Good question! You should ask about the neighbor next.", "coaching"],
    ["In this scenario the stove is gas.", "coaching"],
    ["As a dispatcher you would want my number.", "coaching"],
  ])("replaces %j (%s)", (raw, violation) => {
    const result = guardCallerReply(raw, s, { fallbackIndex: 1 });
    expect(result.violation).toBe(violation);
    expect(result.text).toBe(s.script.fallback[1]);
  });

  it("replaces a refusal with a fallback line", () => {
    const result = guardCallerReply("", s, { refused: true, fallbackIndex: 5 });
    expect(result).toEqual({
      text: s.script.fallback[5 % s.script.fallback.length],
      violation: "refusal",
    });
  });

  it("strips stage directions, speaker labels and wrapping quotes", () => {
    expect(
      guardCallerReply('Dana: "*sobbing* Please hurry! [coughs]"', s, { fallbackIndex: 0 }).text,
    ).toBe("Please hurry!");
  });

  it("treats a reply that is only stage directions as empty", () => {
    expect(guardCallerReply("*coughs*", s, { fallbackIndex: 0 }).violation).toBe("empty");
  });

  it("trims long replies at a sentence boundary", () => {
    const long = "Please hurry. ".repeat(60);
    const { text } = guardCallerReply(long, s, { fallbackIndex: 0 });
    expect(text.length).toBeLessThanOrEqual(420);
    expect(text.endsWith(".")).toBe(true);
  });

  it("does not flag ordinary words that overlap the blocklist loosely", () => {
    expect(
      guardCallerReply("Worst case, the whole kitchen goes.", s, { fallbackIndex: 0 }).violation,
    ).toBeUndefined();
  });
});
