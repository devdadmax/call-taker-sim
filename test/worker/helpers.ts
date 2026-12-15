import { exports } from "cloudflare:workers";

export interface ApiResponse<T = Record<string, unknown>> {
  status: number;
  body: T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api<T = any>(
  method: string,
  path: string,
  body?: unknown,
): Promise<ApiResponse<T>> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await exports.default.fetch(new Request(`https://sim.test${path}`, init));
  return { status: res.status, body: (await res.json()) as T };
}

export async function startCall(scenarioId: string): Promise<string> {
  const res = await api("POST", "/api/calls", { scenarioId });
  if (res.status !== 201)
    throw new Error(`start failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.call.callId as string;
}

export async function say(callId: string, text: string): Promise<string> {
  const res = await api("POST", `/api/calls/${callId}/say`, { text });
  if (res.status !== 200) throw new Error(`say failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.reply.text as string;
}
