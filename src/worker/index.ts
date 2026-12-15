import { z } from "zod";
import { INCIDENT_TYPES, HAZARDS, PRIORITIES } from "../core/cad";
import { UNIVERSAL_CHECKS, BAND_LABELS } from "../core/scoring";
import type { Turn } from "../core/transcript";
import { CallSession, type CallError, type Result } from "./call-session";
import { chooseCaller, readConfig } from "./config";
import { claimVisitorCall, getAttempt, getScenario, listScenarios, spentToday, utcDay } from "./db";
import type { AppEnv } from "./env";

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
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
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
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_json", "The request body is not valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success)
    throw new HttpError(400, "invalid_request", "The request body has invalid fields.");
  return parsed.data;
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
const SayBody = z.object({ text: z.string().max(2000) });
const CadBody = z.object({ cad: z.unknown() });
const HangUpBody = z.object({ cad: z.unknown().optional() });

async function route(request: Request, env: AppEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;

  if (path === "/api/health" && method === "GET") return json({ ok: true });

  if (path === "/api/scenarios" && method === "GET") {
    return json({ scenarios: await listScenarios(env.DB) });
  }

  if (path === "/api/reference" && method === "GET") {
    return json({ incidentTypes: INCIDENT_TYPES, hazards: HAZARDS, priorities: PRIORITIES });
  }

  if (path === "/api/rubric" && method === "GET") {
    return json({ checks: UNIVERSAL_CHECKS, bands: BAND_LABELS });
  }

  if (path === "/api/calls" && method === "POST") {
    const { scenarioId } = await readJson(request, StartBody);
    const config = readConfig(env);
    const found = await getScenario(env.DB, scenarioId);
    if (!found) throw new HttpError(404, "not_found", "No such scenario.");

    const day = utcDay();
    const visitor = await visitorKey(request, config.visitorSalt, day);
    if (!(await claimVisitorCall(env.DB, visitor, day, config.visitorDailyCap))) {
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
      const { text } = await readJson(request, SayBody);
      return json(unwrap(await stub.say(text)));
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
    const transcript = (attempt.transcript as Turn[]).map(({ speaker, text, at }) => ({
      speaker,
      text,
      at,
    }));
    return json({ attempt: { ...attempt, transcript } });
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
