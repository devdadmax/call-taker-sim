import { describe, expect, it } from "vitest";
import { ScriptedCaller } from "../../src/core/caller/scripted";
import { initialCallerState, type CallerState } from "../../src/core/caller/types";
import type { Scenario } from "../../src/core/scenario";
import type { Turn } from "../../src/core/transcript";
import { scenario } from "./helpers";

async function converse(s: Scenario, messages: string[]): Promise<string[]> {
  const caller = new ScriptedCaller();
  const transcript: Turn[] = [];
  let state: CallerState = initialCallerState();
  const replies: string[] = [];
  for (const [i, text] of messages.entries()) {
    transcript.push({ speaker: "trainee", text, at: i * 2000 });
    const reply = await caller.reply({ scenario: s, transcript, state });
    state = reply.state;
    transcript.push({ speaker: "caller", text: reply.text, at: i * 2000 + 1000 });
    replies.push(reply.text);
  }
  return replies;
}

describe("ScriptedCaller", () => {
  it("answers the location question with the scripted location", async () => {
    const [reply] = await converse(scenario("kitchen-fire"), [
      "911, what is the address of your emergency?",
    ]);
    expect(reply).toContain("2217 Alder");
  });

  it("is deterministic", async () => {
    const msgs = ["911, what's your emergency?", "Where are you?", "Is anyone hurt?", "okay"];
    expect(await converse(scenario("kitchen-fire"), msgs)).toEqual(
      await converse(scenario("kitchen-fire"), msgs),
    );
  });

  it("answers two questions in one reply", async () => {
    const [reply] = await converse(scenario("kitchen-fire"), [
      "Where are you and what's your callback number?",
    ]);
    expect(reply).toContain("2217 Alder");
    expect(reply).toContain("555-555-0142");
  });

  it("falls back to an in-character line for unrecognized input", async () => {
    const s = scenario("kitchen-fire");
    const replies = await converse(s, ["hmm", "ok"]);
    expect(s.script.fallback).toContain(replies[0]);
    expect(s.script.fallback).toContain(replies[1]);
    expect(replies[0]).not.toBe(replies[1]);
  });

  it("does not reveal facts that were not asked for", async () => {
    const [reply] = await converse(scenario("kitchen-fire"), [
      "911, what is the address of your emergency?",
    ]);
    expect(reply).not.toContain("0142");
  });

  it("refuses first and gives in when asked again (uncooperative caller)", async () => {
    const replies = await converse(scenario("domestic-neighbor"), [
      "What's your callback number?",
      "I need a number in case we get disconnected.",
    ]);
    expect(replies[0]).not.toMatch(/0163/);
    expect(replies[1]).toContain("555-555-0163");
  });

  it("gives the wrong road first and corrects it once the location is challenged", async () => {
    const replies = await converse(scenario("crash-wrong-road"), [
      "911, what is the address of your emergency?",
      "Do you see a mile marker or a landmark?",
      "Where are you again?",
    ]);
    expect(replies[0]).toContain("Highway 9");
    expect(replies[1]).toContain("County Road 9");
    // After the correction, asking again keeps the corrected location.
    expect(replies[2]).toContain("County Road 9");
  });

  it("treats a read-back of the true address as verification", async () => {
    const replies = await converse(scenario("kitchen-fire"), [
      "Where are you?",
      "Is that 2217 Alder Street?",
    ]);
    expect(replies[1]).toMatch(/^Yes/);
  });

  it("reacts to scenario instructions", async () => {
    const [reply] = await converse(scenario("cardiac-arrest"), [
      "Put the heel of your hand on the center of his chest and push hard and fast.",
    ]);
    expect(reply).toMatch(/pushing/i);
  });
});
