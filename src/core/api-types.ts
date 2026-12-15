import type { CadEntry } from "./cad";
import type { ScenarioSummary } from "./scenario";
import type { Scorecard } from "./scoring";
import type { Turn } from "./transcript";

// Shapes returned by the JSON API, shared by the Worker and the browser client.

export interface PublicCall {
  callId: string;
  status: "active" | "ended";
  provider: "scripted" | "anthropic";
  /** Set when the trainee should know something about this call, such as a fallback to the scripted caller. */
  notice: string | null;
  startedAt: number;
  elapsedMs: number;
  transcript: Turn[];
  cad: CadEntry;
  dispatchedAtMs: number | null;
  attemptId: string | null;
  limits: { maxMessageChars: number; maxTraineeTurns: number; maxCallMs: number };
}

export interface PublicAttempt {
  id: string;
  endedAt: number;
  callerProvider: string;
  scorecard: Scorecard;
  transcript: Turn[];
}

export interface ApiError {
  error: { code: string; message: string };
}

export type { ScenarioSummary };
