import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyCad } from "../../src/core/cad";
import { LIMITS } from "../../src/worker/call-session";
import { MAX_BODY_BYTES } from "../../src/worker/http";
import * as entry from "../../src/worker/index";
import worker from "../../src/worker/index";
import { api, randomIp, say, startCall } from "./helpers";

function session(callId: string) {
  return env.CALL_SESSION.get(env.CALL_SESSION.idFromString(callId));
}

async function storedKeys(callId: string): Promise<number> {
  return runInDurableObject(session(callId), async (_instance, state) => {
    return (await state.storage.list()).size;
  });
}

async function alarmAt(callId: string): Promise<number | null> {
  return runInDurableObject(session(callId), (_instance, state) => state.storage.getAlarm());
}

describe("Worker entry module", () => {
  it("exports only the handler and the Durable Object class, as workerd requires", () => {
    expect(Object.keys(entry).sort()).toEqual(["CallSession", "default"]);
  });
});

describe("API response headers", () => {
  it.each([
    ["GET", "/api/scenarios", 200],
    ["GET", "/api/nope", 404],
  ])("%s %s carries the security headers", async (method, path, status) => {
    const res = await api(method, path);
    expect(res.status).toBe(status);
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers non-API paths that reach the Worker with a 404", async () => {
    const res = await exports.default.fetch(new Request("https://sim.test/wp-login.php"));
    expect(res.status).toBe(404);
  });
});

describe("model calls in the public configuration", () => {
  afterEach(() => vi.restoreAllMocks());

  it("runs scripted with no outbound requests even if the model caller, review and a key are set", async () => {
    const outbound = vi.spyOn(globalThis, "fetch");
    // The Worker gets a hostile env; the CallSession keeps the deployed vars, as in production.
    const hostile = {
      ...env,
      CALLER_PROVIDER: "anthropic",
      REVIEW_PROVIDER: "anthropic",
      ANTHROPIC_API_KEY: "sk-not-a-real-key",
      DAILY_LLM_BUDGET_USD: "100",
    };
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await worker.fetch(
        new Request(`https://sim.test${path}`, {
          method,
          headers: { "content-type": "application/json", "cf-connecting-ip": randomIp() },
          body: body === undefined ? null : JSON.stringify(body),
        }),
        hostile,
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { status: res.status, body: (await res.json()) as any };
    };

    const scenarios = await call("GET", "/api/scenarios");
    expect(scenarios.body).toMatchObject({ caller: "scripted" });
    const rubric = await call("GET", "/api/rubric");
    expect(rubric.body).toMatchObject({ modelReview: false });

    const started = await call("POST", "/api/calls", { scenarioId: "loud-party" });
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({ call: { provider: "scripted", notice: null } });
    const callId = started.body.call.callId as string;

    const said = await call("POST", `/api/calls/${callId}/say`, { text: "Where are you?" });
    expect(said.status).toBe(200);
    const hung = await call("POST", `/api/calls/${callId}/hangup`, {});
    expect(hung.body).toMatchObject({ scorecard: { review: { status: "skipped" } } });

    expect(outbound).not.toHaveBeenCalled();
    const row = await env.DB.prepare(
      "SELECT caller_provider, cost_micros FROM attempts WHERE id = ?",
    )
      .bind(hung.body.attemptId)
      .first();
    expect(row).toEqual({ caller_provider: "scripted", cost_micros: 0 });
  });
});

describe("request limits", () => {
  it("rejects bodies over the size limit", async () => {
    const callId = await startCall("loud-party");
    const res = await api("PUT", `/api/calls/${callId}/cad`, {
      cad: emptyCad(),
      padding: "x".repeat(MAX_BODY_BYTES),
    });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("too_large");
  });

  it("rejects an oversized body even without a content-length header", async () => {
    const big = JSON.stringify({ scenarioId: "loud-party", padding: "x".repeat(MAX_BODY_BYTES) });
    const stream = new Blob([big]).stream();
    const res = await exports.default.fetch(
      new Request("https://sim.test/api/calls", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": randomIp() },
        body: stream,
        // @ts-expect-error duplex is required for streamed request bodies
        duplex: "half",
      }),
    );
    expect(res.status).toBe(413);
  });

  it("rate limits one client across the API", async () => {
    const ip = randomIp();
    const statuses: number[] = [];
    for (let i = 0; i < 121; i++) {
      statuses.push((await api("GET", "/api/reference", undefined, { ip })).status);
    }
    expect(statuses.slice(0, 120).every((s) => s === 200)).toBe(true);
    expect(statuses[120]).toBe(429);
    const blocked = await api("GET", "/api/reference", undefined, { ip });
    expect(blocked.body.error.code).toBe("rate_limited");
    // Another client is unaffected.
    expect((await api("GET", "/api/reference")).status).toBe(200);
  });

  it("limits how fast one client can start calls, before touching the database", async () => {
    const ip = randomIp();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      statuses.push((await api("POST", "/api/calls", { scenarioId: "loud-party" }, { ip })).status);
    }
    expect(statuses).toEqual([201, 201, 201, 201, 201, 201, 429]);
  });

  it("enforces the daily call cap per client", async () => {
    const ip = randomIp();
    const cap = Number(env.VISITOR_DAILY_CALL_CAP);
    // Use all but one of today's calls, then start the last one through the normal path.
    for (let i = 0; i < cap - 1; i++) {
      const res = await worker.fetch(
        new Request("https://sim.test/api/calls", {
          method: "POST",
          headers: { "content-type": "application/json", "cf-connecting-ip": ip },
          body: JSON.stringify({ scenarioId: "loud-party" }),
        }),
        // A generous start limit so only the daily cap is under test.
        { ...env, START_LIMIT: { limit: async () => ({ success: true }) } },
      );
      expect(res.status).toBe(201);
    }
    expect((await api("POST", "/api/calls", { scenarioId: "loud-party" }, { ip })).status).toBe(
      201,
    );
    const over = await api("POST", "/api/calls", { scenarioId: "loud-party" }, { ip });
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe("daily_limit");
  });

  it("caps autosaves per call but keeps taking the CAD entry with messages", async () => {
    const callId = await startCall("loud-party");
    for (let i = 0; i < LIMITS.maxCadSaves; i++) {
      const res = await api("PUT", `/api/calls/${callId}/cad`, {
        cad: { ...emptyCad(), narrative: `save ${i}` },
      });
      expect(res.status).toBe(200);
    }
    const capped = await api("PUT", `/api/calls/${callId}/cad`, { cad: emptyCad() });
    expect(capped.status).toBe(429);
    expect(capped.body.error.code).toBe("cad_limit");

    const cad = { ...emptyCad(), location: "905 Sycamore Ln" };
    const said = await api("POST", `/api/calls/${callId}/say`, { text: "Where are you?", cad });
    expect(said.status).toBe(200);
    const view = await api("GET", `/api/calls/${callId}`);
    expect(view.body.call.cad.location).toBe("905 Sycamore Ln");
  });

  it("keeps the message when the CAD entry sent with it is invalid", async () => {
    const callId = await startCall("loud-party");
    const res = await api("POST", `/api/calls/${callId}/say`, {
      text: "Where are you?",
      cad: { ...emptyCad(), incidentType: "ALIENS" },
    });
    expect(res.status).toBe(200);
    const view = await api("GET", `/api/calls/${callId}`);
    expect(view.body.call.transcript).toHaveLength(2);
    expect(view.body.call.cad.incidentType).toBe("");
  });

  it("stops a call at the message limit", async () => {
    const callId = await startCall("loud-party");
    for (let i = 0; i < LIMITS.maxTraineeTurns; i++) await say(callId, "Okay.");
    const res = await api("POST", `/api/calls/${callId}/say`, { text: "Okay." });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("turn_limit");
  });
});

describe("Durable Object cleanup", () => {
  it("schedules an abandoned call for deletion after the call time limit", async () => {
    const before = Date.now();
    const callId = await startCall("loud-party");
    const at = await alarmAt(callId);
    expect(at).not.toBeNull();
    expect(at!).toBeGreaterThanOrEqual(before + LIMITS.maxCallMs + LIMITS.abandonedRetainMs);
    expect(at!).toBeLessThanOrEqual(Date.now() + LIMITS.maxCallMs + LIMITS.abandonedRetainMs);
  });

  it("deletes an abandoned call's storage and alarm when the alarm fires", async () => {
    const callId = await startCall("loud-party");
    await say(callId, "Where are you?");
    expect(await storedKeys(callId)).toBeGreaterThan(0);

    expect(await runDurableObjectAlarm(session(callId))).toBe(true);
    expect(await storedKeys(callId)).toBe(0);
    expect(await alarmAt(callId)).toBeNull();
    expect((await api("GET", `/api/calls/${callId}`)).status).toBe(404);
    // Later requests don't recreate storage.
    await api("PUT", `/api/calls/${callId}/cad`, { cad: emptyCad() });
    expect(await storedKeys(callId)).toBe(0);
  });

  it("moves cleanup up once the scorecard is stored, and keeps the attempt in D1", async () => {
    const callId = await startCall("loud-party");
    const hung = await api("POST", `/api/calls/${callId}/hangup`, {});
    const attemptId = hung.body.attemptId as string;
    const at = await alarmAt(callId);
    expect(at).not.toBeNull();
    expect(at!).toBeLessThanOrEqual(Date.now() + LIMITS.endedRetainMs);

    expect(await runDurableObjectAlarm(session(callId))).toBe(true);
    expect(await storedKeys(callId)).toBe(0);
    expect(await alarmAt(callId)).toBeNull();
    expect((await api("GET", `/api/attempts/${attemptId}`)).status).toBe(200);
  });
});
