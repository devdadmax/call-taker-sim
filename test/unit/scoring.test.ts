import { describe, expect, it } from "vitest";
import { scoreCall, UNIVERSAL_CHECKS, type CallRecord } from "../../src/core/scoring";
import { cad, scenario, transcript } from "./helpers";

const goodCad = cad({
  location: "2217 Alder St Unit A",
  incidentType: "STRUCTURE_FIRE",
  priority: 1,
  callbackNumber: "(555) 555-0142",
  callerName: "Dana Ruiz",
  patientCount: 1,
  hazards: ["FIRE_SMOKE", "GAS", "CHILDREN"],
});

const goodTranscript = transcript(
  ["trainee", "911, what is the address of your emergency?"],
  ["caller", "2217 Alder Street! Unit A!"],
  ["trainee", "2217 Alder Street, unit A, is that correct?"],
  ["caller", "Yes!"],
  ["trainee", "Is anyone still inside? Is anyone hurt?"],
  ["caller", "My hand..."],
  ["trainee", "Stay out of the house, don't go back in. What's your callback number?"],
  ["caller", "555-555-0142"],
);

function record(overrides: Partial<CallRecord> = {}): CallRecord {
  return {
    scenario: scenario("kitchen-fire"),
    transcript: goodTranscript,
    cad: goodCad,
    dispatch: { at: 45_000, cad: goodCad },
    endedAt: 120_000,
    ...overrides,
  };
}

function check(card: ReturnType<typeof scoreCall>, id: string) {
  const found = card.checks.find((c) => c.id === id);
  if (!found) throw new Error(`no check ${id}`);
  return found;
}

describe("scoreCall", () => {
  it("scores a complete, well-run call as strong with full points", () => {
    const card = scoreCall(record());
    expect(card.checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(card.score).toBe(100);
    expect(card.band).toBe("strong");
    expect(card.criticalMisses).toEqual([]);
    expect(card.timing).toEqual({ callSeconds: 120, dispatchSeconds: 45, targetSeconds: 90 });
  });

  it("includes every universal check plus the scenario's instruction checks", () => {
    const card = scoreCall(record());
    const ids = card.checks.map((c) => c.id);
    for (const def of UNIVERSAL_CHECKS) expect(ids).toContain(def.id);
    expect(ids).toContain("instruction:told-stay-out");
    expect(ids).toContain("instruction:asked-occupants");
  });

  it("fails location-first when the first question is about something else", () => {
    const card = scoreCall(
      record({
        transcript: transcript(
          ["trainee", "911, what's your emergency?"],
          ["caller", "Fire!"],
          ["trainee", "What's the address?"],
        ),
      }),
    );
    const c = check(card, "location-first");
    expect(c.status).toBe("fail");
    expect(c.detail).toContain("what is happening");
    expect(c.evidence).toBe("911, what's your emergency?");
  });

  it("ignores small talk when finding the first question", () => {
    const card = scoreCall(
      record({
        transcript: transcript(
          ["trainee", "911"],
          ["caller", "Fire!"],
          ["trainee", "Where are you?"],
        ),
      }),
    );
    expect(check(card, "location-first").status).toBe("pass");
  });

  it("accepts a 7-digit callback and rejects a wrong number", () => {
    expect(
      check(
        scoreCall(record({ cad: { ...goodCad, callbackNumber: "555-0142" } })),
        "callback-captured",
      ).status,
    ).toBe("pass");
    expect(
      check(
        scoreCall(record({ cad: { ...goodCad, callbackNumber: "555-555-0143" } })),
        "callback-captured",
      ).status,
    ).toBe("fail");
    expect(
      check(
        scoreCall(record({ cad: { ...goodCad, callbackNumber: "1-555-555-0142" } })),
        "callback-captured",
      ).status,
    ).toBe("pass");
  });

  it("caps the band at needs-work when a critical check is missed", () => {
    const card = scoreCall(record({ cad: { ...goodCad, incidentType: "MEDICAL" } }));
    expect(card.score).toBeGreaterThanOrEqual(85);
    expect(card.band).toBe("needs-work");
    expect(card.criticalMisses).toEqual(["Correct incident type"]);
  });

  it("fails all three dispatch checks when the call was never dispatched", () => {
    const card = scoreCall(record({ dispatch: null }));
    expect(check(card, "dispatched").status).toBe("fail");
    expect(check(card, "time-to-dispatch").status).toBe("fail");
    expect(check(card, "dispatched-with-essentials").status).toBe("fail");
    expect(card.criticalMisses).toContain("Sent the call to dispatch");
    expect(card.timing.dispatchSeconds).toBeNull();
  });

  it("fails time-to-dispatch when slower than the scenario target", () => {
    const c = check(
      scoreCall(record({ dispatch: { at: 95_000, cad: goodCad } })),
      "time-to-dispatch",
    );
    expect(c.status).toBe("fail");
    expect(c.detail).toContain("95s");
  });

  it("checks the CAD as it was at dispatch, not at hang-up", () => {
    const early = cad({ incidentType: "STRUCTURE_FIRE" });
    const c = check(
      scoreCall(record({ dispatch: { at: 10_000, cad: early } })),
      "dispatched-with-essentials",
    );
    expect(c.status).toBe("fail");
    expect(c.detail).toContain("a correct location");
  });

  it("names the missing hazards", () => {
    const c = check(
      scoreCall(record({ cad: { ...goodCad, hazards: ["FIRE_SMOKE"] } })),
      "hazards-recorded",
    );
    expect(c.status).toBe("fail");
    expect(c.detail).toContain("Gas or propane");
    expect(c.detail).toContain("Children on scene");
  });

  it("rejects the caller's wrong road in the wrong-location scenario", () => {
    const s = scenario("crash-wrong-road");
    const wrong = cad({ location: "Highway 9 outside Millbrook", incidentType: "TRAFFIC_INJURY" });
    const right = cad({
      location: "CR 9 at Mill Creek bridge MM 14",
      incidentType: "TRAFFIC_INJURY",
    });
    expect(check(scoreCall(record({ scenario: s, cad: wrong })), "address-correct").status).toBe(
      "fail",
    );
    expect(check(scoreCall(record({ scenario: s, cad: right })), "address-correct").status).toBe(
      "pass",
    );
  });

  it("skips the patient count when the caller cannot know it, and excludes it from the total", () => {
    const s = scenario("domestic-neighbor");
    const card = scoreCall(record({ scenario: s }));
    expect(check(card, "patients-recorded").status).toBe("skipped");
    const counted = card.checks
      .filter((c) => c.status !== "skipped")
      .reduce((n, c) => n + c.weight, 0);
    expect(card.possible).toBe(counted);
  });

  it("skips hazards-recorded when the scenario has no hazards", () => {
    expect(
      check(scoreCall(record({ scenario: scenario("loud-party") })), "hazards-recorded").status,
    ).toBe("skipped");
  });

  it("scores an empty call at or near zero", () => {
    const card = scoreCall(record({ transcript: [], cad: cad(), dispatch: null, endedAt: 3_000 }));
    expect(card.score).toBe(0);
    expect(card.band).toBe("needs-work");
    expect(check(card, "location-first").detail).toContain("No recognizable question");
  });

  it("reveals the scenario facts in the debrief", () => {
    const { debrief } = scoreCall(record());
    expect(debrief.location).toContain("2217 Alder Street");
    expect(debrief.callback).toBe("555-555-0142");
    expect(debrief.incidentTypes).toEqual(["Structure fire"]);
  });

  it("is a pure function of its input", () => {
    expect(scoreCall(record())).toEqual(scoreCall(record()));
  });
});
