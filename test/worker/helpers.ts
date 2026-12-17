import { exports } from "cloudflare:workers";

export interface ApiResponse<T = Record<string, unknown>> {
  status: number;
  body: T;
  headers: Headers;
}

/** A fresh client address, so tests don't share rate limits or the daily call cap by accident. */
export function randomIp(): string {
  const [a = 0, b = 0, c = 0] = crypto.getRandomValues(new Uint8Array(3));
  return `10.${a}.${b}.${c}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api<T = any>(
  method: string,
  path: string,
  body?: unknown,
  { ip = randomIp() }: { ip?: string } = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { "cf-connecting-ip": ip };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await exports.default.fetch(new Request(`https://sim.test${path}`, init));
  return { status: res.status, body: (await res.json()) as T, headers: res.headers };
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
