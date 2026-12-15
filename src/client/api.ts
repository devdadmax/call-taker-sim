import type { ApiError, PublicAttempt, PublicCall, ScenarioSummary } from "../core/api-types";
import type { CadEntry } from "../core/cad";
import type { CheckDefinition, Scorecard } from "../core/scoring";
import type { Turn } from "../core/transcript";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: { accept: "application/json" } };
  if (body !== undefined) {
    init.headers = { ...init.headers, "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiRequestError(0, "network", "Could not reach the server. Check your connection.");
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (data as ApiError | null)?.error;
    throw new ApiRequestError(
      res.status,
      err?.code ?? "error",
      err?.message ?? `Request failed (${res.status}).`,
    );
  }
  return data as T;
}

export const api = {
  scenarios: () => request<{ scenarios: ScenarioSummary[] }>("GET", "/api/scenarios"),
  rubric: () =>
    request<{ checks: CheckDefinition[]; bands: Record<string, string> }>("GET", "/api/rubric"),
  startCall: (scenarioId: string) =>
    request<{ call: PublicCall }>("POST", "/api/calls", { scenarioId }),
  getCall: (callId: string) => request<{ call: PublicCall }>("GET", `/api/calls/${callId}`),
  say: (callId: string, text: string) =>
    request<{ heard: Turn; reply: Turn; elapsedMs: number }>("POST", `/api/calls/${callId}/say`, {
      text,
    }),
  saveCad: (callId: string, cad: CadEntry) =>
    request<{ cad: CadEntry }>("PUT", `/api/calls/${callId}/cad`, { cad }),
  dispatch: (callId: string, cad: CadEntry) =>
    request<{ dispatchedAtMs: number }>("POST", `/api/calls/${callId}/dispatch`, { cad }),
  hangUp: (callId: string, cad: CadEntry) =>
    request<{ attemptId: string; scorecard: Scorecard }>("POST", `/api/calls/${callId}/hangup`, {
      cad,
    }),
  attempt: (attemptId: string) =>
    request<{ attempt: PublicAttempt }>("GET", `/api/attempts/${attemptId}`),
};
