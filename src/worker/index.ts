import { z } from "zod";
import { INCIDENT_TYPES, HAZARDS, PRIORITIES } from "../core/cad";
import { UNIVERSAL_CHECKS, BAND_LABELS } from "../core/scoring";
import { CallSession, type CallError, type Result } from "./call-session";
import { chooseCaller, readConfig } from "./config";
import { claimVisitorCall, getAttempt, getScenario, listScenarios, spentToday, utcDay } from "./db";
import type { AppEnv } from "./env";
import { API_SECURITY_HEADERS, MAX_BODY_BYTES } from "./http";

export { CallSession };

const STATUS: Record<CallError, number> = {
  not_found: 404,
  ended: 409,
  busy: 409,
  too_long: 400,
  turn_limit: 429,
  time_limit: 409,
  invalid_cad: 400,
  caller_failed: 502,
  cad_limit: 429,
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...API_SECURITY_HEADERS,
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function errorResponse(status: number, code: string, message: string): Response {
  return json({ error: { code, message } }, status);
}

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new HttpError(STATUS[result.error], result.error, result.message);
  return result.value;
}

async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    throw new HttpError(
      415,
      "unsupported_media_type",
      "Send JSON with content-type application/json.",
    );
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) throw tooLarge();
  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) throw tooLarge();
    body = JSON.parse(text);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "invalid_json", "The request body is not valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success)
    throw new HttpError(400, "invalid_request", "The request body has invalid fields.");
  return parsed.data;
}

function tooLarge(): HttpError {
  return new HttpError(413, "too_large", "The request body is too large.");
}

/** A salted, per-day hash of the client IP, so the cap works without storing addresses. */
async function visitorKey(request: Request, salt: string, day: string): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${salt}:${day}:${ip}`),
  );
  return [...new Uint8Array(digest)]
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const CALL_ID = /^[0-9a-f]{64}$/;

function callStub(env: AppEnv, callId: string): DurableObjectStub<CallSession> {
  if (!CALL_ID.test(callId)) throw new HttpError(404, "not_found", "No such call.");
  let id: DurableObjectId;
  try {
    id = env.CALL_SESSION.idFromString(callId);
  } catch {
    // Well-formed but not minted by this namespace.
    throw new HttpError(404, "not_found", "No such call.");
  }
  return env.CALL_SESSION.get(id);
}

const StartBody = z.object({ scenarioId: z.string().min(1).max(100) });
const SayBody = z.object({ text: z.string().max(2000), cad: z.unknown().optional() });
const CadBody = z.object({ cad: z.unknown() });
const HangUpBody = z.object({ cad: z.unknown().optional() });

/** Per-client rate limits, checked before any storage work. */
async function enforceRateLimits(env: AppEnv, client: string, isCallStart: boolean): Promise<void> {
  if (!(await env.API_LIMIT.limit({ key: client })).success) {
    throw new HttpError(429, "rate_limited", "Too many requests. Wait a minute and try again.");
  }
  if (isCallStart && !(await env.START_LIMIT.limit({ key: client })).success) {
    throw new HttpError(
      429,
      "rate_limited",
      "Too many calls started in a short time. Wait a minute and try again.",
    );
  }
}

async function route(request: Request, env: AppEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;

  // Only /api/* is routed to the Worker first; anything else here is a miss.
  if (path !== "/api" && !path.startsWith("/api/")) {
    throw new HttpError(404, "not_found", "Not found.");
  }

  const config = readConfig(env);
  const day = utcDay();
  const client = await visitorKey(request, config.visitorSalt, day);
  await enforceRateLimits(env, client, path === "/api/calls" && method === "POST");

  if (path === "/api/health" && method === "GET") return json({ ok: true });

  if (path === "/api/scenarios" && method === "GET") {
    return json({ scenarios: await listScenarios(env.DB), caller: config.callerProvider });
  }

  if (path === "/api/reference" && method === "GET") {
    return json({ incidentTypes: INCIDENT_TYPES, hazards: HAZARDS, priorities: PRIORITIES });
  }

  if (path === "/api/rubric" && method === "GET") {
    return json({
      checks: UNIVERSAL_CHECKS,
      bands: BAND_LABELS,
      modelReview: config.reviewProvider !== "none",
    });
  }

  if (path === "/api/calls" && method === "POST") {
    const { scenarioId } = await readJson(request, StartBody);
    const found = await getScenario(env.DB, scenarioId);
    if (!found) throw new HttpError(404, "not_found", "No such scenario.");

    if (!(await claimVisitorCall(env.DB, client, day, config.visitorDailyCap))) {
      throw new HttpError(
        429,
        "daily_limit",
        "You have reached today's practice call limit. Try again tomorrow.",
      );
    }

    const choice = chooseCaller(
      config,
      config.callerProvider === "anthropic" ? await spentToday(env.DB, day) : 0,
    );
    const id = env.CALL_SESSION.newUniqueId();
    const stub = env.CALL_SESSION.get(id);
    const call = await stub.start({
      callId: id.toString(),
      scenario: found.scenario,
      scenarioHash: found.contentHash,
      provider: choice.provider,
      notice: choice.notice,
    });
    return json({ call }, 201);
  }

  const callMatch = /^\/api\/calls\/([^/]+)(?:\/(say|cad|dispatch|hangup))?$/.exec(path);
  if (callMatch) {
    const [, callId = "", action] = callMatch;
    const stub = callStub(env, callId);
    if (!action && method === "GET") return json({ call: unwrap(await stub.view()) });
    if (action === "say" && method === "POST") {
      const { text, cad } = await readJson(request, SayBody);
      return json(unwrap(await stub.say(text, cad)));
    }
    if (action === "cad" && method === "PUT") {
      const { cad } = await readJson(request, CadBody);
      return json({ cad: unwrap(await stub.updateCad(cad)) });
    }
    if (action === "dispatch" && method === "POST") {
      const { cad } = await readJson(request, CadBody);
      return json(unwrap(await stub.dispatch(cad)));
    }
    if (action === "hangup" && method === "POST") {
      const { cad } = await readJson(request, HangUpBody);
      return json(unwrap(await stub.hangUp(cad)));
    }
    throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  }

  const attemptMatch = /^\/api\/attempts\/([0-9a-f-]{36})$/.exec(path);
  if (attemptMatch && method === "GET") {
    const attempt = await getAttempt(env.DB, attemptMatch[1] ?? "");
    if (!attempt) throw new HttpError(404, "not_found", "No such attempt.");
    return json({ attempt });
  }

  throw new HttpError(404, "not_found", "Not found.");
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (err) {
      if (err instanceof HttpError) return errorResponse(err.status, err.code, err.message);
      console.error("unhandled error", err);
      return errorResponse(500, "internal", "Something went wrong.");
    }
  },
} satisfies ExportedHandler<AppEnv>;
