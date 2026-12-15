import { listDurableObjectIds, runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { emptyCad } from "../../src/core/cad";
import { api, say, startCall } from "./helpers";

const fireCad = {
  ...emptyCad(),
  location: "2217 Alder St Unit A",
  incidentType: "STRUCTURE_FIRE",
  priority: 1,
  callbackNumber: "555-555-0142",
  callerName: "Dana Ruiz",
  patientCount: 1,
  hazards: ["FIRE_SMOKE", "GAS", "CHILDREN"],
};

describe("public endpoints", () => {
  it("reports health", async () => {
    expect(await api("GET", "/api/health")).toEqual({ status: 200, body: { ok: true } });
  });

  it("lists scenarios without hidden facts", async () => {
    const res = await api("GET", "/api/scenarios");
    expect(res.status).toBe(200);
    expect(res.body.scenarios).toHaveLength(5);
    expect(Object.keys(res.body.scenarios[0]).sort()).toEqual([
      "callerBehavior",
      "difficulty",
      "id",
      "teaser",
    ]);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("2217");
    expect(text).not.toContain("555-555");
  });

  it("orders scenarios from intro to hard", async () => {
    const res = await api("GET", "/api/scenarios");
    const order = { intro: 0, standard: 1, hard: 2 } as Record<string, number>;
    const ranks = res.body.scenarios.map((s: { difficulty: string }) => order[s.difficulty]);
    expect(ranks).toEqual([...ranks].sort());
  });

  it("publishes the universal rubric and CAD reference lists", async () => {
    const rubric = await api("GET", "/api/rubric");
    expect(rubric.body.checks.map((c: { id: string }) => c.id)).toContain("location-first");
    const ref = await api("GET", "/api/reference");
    expect(ref.body.incidentTypes.length).toBeGreaterThan(5);
  });

  it("returns JSON 404s for unknown API paths", async () => {
    const res = await api("GET", "/api/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });
});

describe("starting a call", () => {
  it("rejects an unknown scenario", async () => {
    const res = await api("POST", "/api/calls", { scenarioId: "no-such-call" });
    expect(res.status).toBe(404);
  });

  it("requires a JSON body", async () => {
    const { exports } = await import("cloudflare:workers");
    const res = await exports.default.fetch(
      new Request("https://sim.test/api/calls", {
        method: "POST",
        body: "scenarioId=kitchen-fire",
      }),
    );
    expect(res.status).toBe(415);
  });

  it("creates a call on the scripted caller with an empty transcript", async () => {
    const res = await api("POST", "/api/calls", { scenarioId: "kitchen-fire" });
    expect(res.status).toBe(201);
    expect(res.body.call).toMatchObject({
      status: "active",
      provider: "scripted",
      notice: null,
      transcript: [],
    });
    expect(res.body.call.callId).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(res.body)).not.toContain("Alder");
  });
});

describe("working a call", () => {
  it("runs a full call and produces a stored scorecard", async () => {
    const callId = await startCall("kitchen-fire");

    expect(await say(callId, "911, what is the address of your emergency?")).toContain(
      "2217 Alder",
    );
    expect(await say(callId, "2217 Alder Street, unit A, is that right?")).toMatch(/^Yes/);
    await say(callId, "Is anyone still inside? Is anyone hurt?");
    await say(callId, "Stay out of the house and don't go back in.");
    expect(await say(callId, "What's your callback number?")).toContain("555-555-0142");

    const cad = await api("PUT", `/api/calls/${callId}/cad`, { cad: fireCad });
    expect(cad.status).toBe(200);
    const dispatched = await api("POST", `/api/calls/${callId}/dispatch`, { cad: fireCad });
    expect(dispatched.status).toBe(200);
    expect(typeof dispatched.body.dispatchedAtMs).toBe("number");

    const hung = await api("POST", `/api/calls/${callId}/hangup`, { cad: fireCad });
    expect(hung.status).toBe(200);
    const { attemptId, scorecard } = hung.body;
    expect(scorecard.score).toBe(100);
    expect(scorecard.band).toBe("strong");
    expect(scorecard.review.status).toBe("skipped");

    const attempt = await api("GET", `/api/attempts/${attemptId}`);
    expect(attempt.status).toBe(200);
    expect(attempt.body.attempt.scorecard).toEqual(scorecard);
    expect(attempt.body.attempt.transcript).toHaveLength(10);

    const row = await env.DB.prepare(
      "SELECT caller_provider, trainee_turns, score FROM attempts WHERE id = ?",
    )
      .bind(attemptId)
      .first();
    expect(row).toEqual({ caller_provider: "scripted", trainee_turns: 5, score: 100 });
  });

  it("restores the call state for a page reload without exposing internals", async () => {
    const callId = await startCall("cardiac-arrest");
    await say(callId, "911, what is the address of your emergency?");
    const res = await api("GET", `/api/calls/${callId}`);
    expect(res.body.call.transcript).toHaveLength(2);
    expect(res.body.call.transcript[1]).toEqual({
      speaker: "caller",
      text: expect.any(String),
      at: expect.any(Number),
    });
    expect(JSON.stringify(res.body)).not.toContain("situation");
    expect(JSON.stringify(res.body)).not.toContain("555-555-0187");
  });

  it("echoes the trainee turn with the server's timestamp", async () => {
    const callId = await startCall("loud-party");
    const res = await api("POST", `/api/calls/${callId}/say`, { text: "  Where are you?  " });
    expect(res.body.heard).toEqual({
      speaker: "trainee",
      text: "Where are you?",
      at: expect.any(Number),
    });
    expect(res.body.reply.at).toBeGreaterThanOrEqual(res.body.heard.at);
  });

  it("keeps a CAD update that arrives while the caller is answering", async () => {
    const callId = await startCall("loud-party");
    const cad = { ...emptyCad(), location: "905 Sycamore Ln" };
    await Promise.all([
      api("POST", `/api/calls/${callId}/say`, { text: "Where are you?" }),
      api("PUT", `/api/calls/${callId}/cad`, { cad }),
    ]);
    const res = await api("GET", `/api/calls/${callId}`);
    expect(res.body.call.cad.location).toBe("905 Sycamore Ln");
    expect(res.body.call.transcript).toHaveLength(2);
  });

  it("keeps the first dispatch time when dispatch is pressed again", async () => {
    const callId = await startCall("loud-party");
    const first = await api("POST", `/api/calls/${callId}/dispatch`, { cad: emptyCad() });
    await say(callId, "Where are you?");
    const second = await api("POST", `/api/calls/${callId}/dispatch`, { cad: emptyCad() });
    expect(second.body.dispatchedAtMs).toBe(first.body.dispatchedAtMs);
  });

  it("scores an abandoned call as needing work", async () => {
    const callId = await startCall("loud-party");
    const res = await api("POST", `/api/calls/${callId}/hangup`, {});
    expect(res.status).toBe(200);
    expect(res.body.scorecard.band).toBe("needs-work");
    expect(res.body.scorecard.criticalMisses).toContain("Sent the call to dispatch");
  });

  it("returns the same result when hang-up is repeated", async () => {
    const callId = await startCall("loud-party");
    const a = await api("POST", `/api/calls/${callId}/hangup`, {});
    const b = await api("POST", `/api/calls/${callId}/hangup`, {});
    expect(b.body.attemptId).toBe(a.body.attemptId);
  });

  it("rejects messages after the call has ended", async () => {
    const callId = await startCall("loud-party");
    await api("POST", `/api/calls/${callId}/hangup`, {});
    const res = await api("POST", `/api/calls/${callId}/say`, { text: "Hello?" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ended");
  });

  it("rejects empty and oversized messages", async () => {
    const callId = await startCall("loud-party");
    expect((await api("POST", `/api/calls/${callId}/say`, { text: "   " })).status).toBe(400);
    expect((await api("POST", `/api/calls/${callId}/say`, { text: "x".repeat(501) })).status).toBe(
      400,
    );
  });

  it("rejects an invalid CAD entry", async () => {
    const callId = await startCall("loud-party");
    const res = await api("PUT", `/api/calls/${callId}/cad`, {
      cad: { ...emptyCad(), incidentType: "ALIENS" },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_cad");
  });

  it("returns 404 for malformed and unknown call ids", async () => {
    expect((await api("GET", "/api/calls/not-a-call")).status).toBe(404);
    expect((await api("GET", `/api/calls/${"a".repeat(64)}`)).status).toBe(404);
  });

  it("deletes a call's working state when its cleanup alarm fires", async () => {
    const callId = await startCall("loud-party");
    const stub = env.CALL_SESSION.get(env.CALL_SESSION.idFromString(callId));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect((await api("GET", `/api/calls/${callId}`)).status).toBe(404);
    expect((await listDurableObjectIds(env.CALL_SESSION)).length).toBeGreaterThan(0);
  });
});
