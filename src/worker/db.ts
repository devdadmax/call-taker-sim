import type { PublicAttempt } from "../core/api-types";
import type { Turn } from "../core/transcript";
import { parseScenario, type Scenario, type ScenarioSummary } from "../core/scenario";
import type { Scorecard } from "../core/scoring";
import type { LlmUsage } from "../core/usage";

export function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export async function listScenarios(db: D1Database): Promise<ScenarioSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT id, body FROM scenarios WHERE active = 1
       ORDER BY CASE difficulty WHEN 'intro' THEN 0 WHEN 'standard' THEN 1 ELSE 2 END, id`,
    )
    .all<{ id: string; body: string }>();
  return results.map((row) => {
    const s = parseScenario(JSON.parse(row.body));
    return {
      id: s.id,
      teaser: s.teaser,
      difficulty: s.difficulty,
      callerBehavior: s.callerBehavior,
    };
  });
}

export async function getScenario(
  db: D1Database,
  id: string,
): Promise<{ scenario: Scenario; contentHash: string } | null> {
  const row = await db
    .prepare(`SELECT body, content_hash FROM scenarios WHERE id = ? AND active = 1`)
    .bind(id)
    .first<{ body: string; content_hash: string }>();
  if (!row) return null;
  return { scenario: parseScenario(JSON.parse(row.body)), contentHash: row.content_hash };
}

/** Counts a call against the visitor's daily cap. Returns false, without counting, once the cap is reached. */
export async function claimVisitorCall(
  db: D1Database,
  visitor: string,
  day: string,
  cap: number,
): Promise<boolean> {
  if (cap <= 0) return false;
  const row = await db
    .prepare(
      `INSERT INTO visitor_usage (visitor, day, calls) VALUES (?1, ?2, 1)
       ON CONFLICT (visitor, day) DO UPDATE SET calls = calls + 1 WHERE calls < ?3
       RETURNING calls`,
    )
    .bind(visitor, day, cap)
    .first<{ calls: number }>();
  return row !== null;
}

export async function spentToday(db: D1Database, day: string): Promise<number> {
  const row = await db
    .prepare(`SELECT cost_micros FROM llm_spend WHERE day = ?`)
    .bind(day)
    .first<{ cost_micros: number }>();
  return row?.cost_micros ?? 0;
}

export async function recordSpend(
  db: D1Database,
  day: string,
  usage: LlmUsage,
  costMicros: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO llm_spend (day, input_tokens, output_tokens, cost_micros) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (day) DO UPDATE SET
         input_tokens = input_tokens + excluded.input_tokens,
         output_tokens = output_tokens + excluded.output_tokens,
         cost_micros = cost_micros + excluded.cost_micros`,
    )
    .bind(
      day,
      usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
      usage.outputTokens,
      costMicros,
    )
    .run();
}

export interface AttemptRow {
  id: string;
  scenarioId: string;
  scenarioHash: string;
  callerProvider: string;
  callerModel: string | null;
  startedAt: number;
  endedAt: number;
  dispatchMs: number | null;
  scorecard: Scorecard;
  transcript: unknown;
  cad: unknown;
  traineeTurns: number;
  guardedReplies: number;
  usage: LlmUsage;
  costMicros: number;
  callerLatencyMsAvg: number | null;
}

export async function insertAttempt(db: D1Database, a: AttemptRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO attempts (id, scenario_id, scenario_hash, caller_provider, caller_model, started_at,
         ended_at, dispatch_ms, score, band, scorecard, transcript, cad, trainee_turns, guarded_replies,
         input_tokens, output_tokens, cost_micros, caller_latency_ms_avg)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)`,
    )
    .bind(
      a.id,
      a.scenarioId,
      a.scenarioHash,
      a.callerProvider,
      a.callerModel,
      a.startedAt,
      a.endedAt,
      a.dispatchMs,
      a.scorecard.score,
      a.scorecard.band,
      JSON.stringify(a.scorecard),
      JSON.stringify(a.transcript),
      JSON.stringify(a.cad),
      a.traineeTurns,
      a.guardedReplies,
      a.usage.inputTokens + a.usage.cacheReadTokens + a.usage.cacheWriteTokens,
      a.usage.outputTokens,
      a.costMicros,
      a.callerLatencyMsAvg,
    )
    .run();
}

export async function getAttempt(db: D1Database, id: string): Promise<PublicAttempt | null> {
  const row = await db
    .prepare(
      `SELECT id, ended_at, caller_provider, scorecard, transcript FROM attempts WHERE id = ?`,
    )
    .bind(id)
    .first<{
      id: string;
      ended_at: number;
      caller_provider: string;
      scorecard: string;
      transcript: string;
    }>();
  if (!row) return null;
  return {
    id: row.id,
    endedAt: row.ended_at,
    callerProvider: row.caller_provider,
    scorecard: JSON.parse(row.scorecard) as Scorecard,
    transcript: (JSON.parse(row.transcript) as Turn[]).map(({ speaker, text, at }) => ({
      speaker,
      text,
      at,
    })),
  };
}
