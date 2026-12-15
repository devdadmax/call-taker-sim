import { describe, expect, it } from "vitest";
import { classify, containsAllTokens } from "../../src/core/intents";

describe("classify", () => {
  it.each([
    ["911, what is the address of your emergency?", ["location"]],
    ["Where are you right now?", ["location"]],
    ["What's the street name?", ["location"]],
    ["911, what's your emergency?", ["nature"]],
    ["What's a good callback number for you?", ["callback"]],
    ["What phone are you calling from?", ["callback"]],
    ["Is anyone hurt?", ["injuries"]],
    ["Is he breathing?", ["breathing"]],
    ["Is he awake?", ["conscious"]],
    ["Are there any weapons?", ["weapons"]],
    ["Is anyone still inside?", ["hazards"]],
    ["What's the nearest cross street?", ["verifyLocation"]],
    ["So you're on Highway 9?", ["verifyLocation"]],
    ["What's your name?", ["callerName"]],
    ["Help is on the way, stay on the line with me.", ["reassurance"]],
    ["911", ["greeting"]],
  ])("%s -> %j", (text, expected) => {
    expect(classify(text)).toEqual(expected);
  });

  it("does not read a house or apartment number as a phone number", () => {
    expect(classify("What's the apartment number?")).not.toContain("callback");
    expect(classify("What's the house number?")).not.toContain("callback");
  });

  it("does not read a street name as the caller's name", () => {
    expect(classify("What's the street name there?")).not.toContain("callerName");
  });

  it("returns several intents when a message asks several things", () => {
    expect(classify("Is anyone hurt, and are there any weapons?")).toEqual(["injuries", "weapons"]);
  });

  it("drops the greeting when something specific was also asked", () => {
    expect(classify("911, where is your emergency?")).toEqual(["location"]);
  });

  it("returns nothing for unrelated text", () => {
    expect(classify("okay")).toEqual([]);
  });
});

describe("containsAllTokens", () => {
  it("matches whole words regardless of case and punctuation", () => {
    expect(containsAllTokens("2217 ALDER ST, unit A", ["2217", "alder"])).toBe(true);
    expect(containsAllTokens("22178 Alderwood", ["2217", "alder"])).toBe(false);
  });

  it("supports alternatives separated by a pipe", () => {
    expect(containsAllTokens("CR 9 MM 14", ["9", "county|cr"])).toBe(true);
    expect(containsAllTokens("County Road 9", ["9", "county|cr"])).toBe(true);
    expect(containsAllTokens("Highway 9", ["9", "county|cr"])).toBe(false);
  });

  it("matches multi-word alternatives", () => {
    expect(containsAllTokens("Apt 2 B", ["2b|2 b"])).toBe(true);
  });
});
