import { DurableObject } from "cloudflare:workers";
import type { PublicCall } from "../core/api-types";
import { CadEntrySchema, emptyCad, type CadEntry } from "../core/cad";
import { AnthropicCaller } from "../core/caller/anthropic";
import { guardCallerReply } from "../core/caller/guard";
import { ScriptedCaller } from "../core/caller/scripted";
import { initialCallerState, type CallerProvider, type CallerState } from "../core/caller/types";
import { AnthropicReviewer } from "../core/review/anthropic";
import { SkippedReviewer, type ReviewResult, type RubricReviewer } from "../core/review/types";
import type { Scenario } from "../core/scenario";
import { scoreCall, type Scorecard } from "../core/scoring";
import type { Turn } from "../core/transcript";
import { addUsage, emptyUsage, estimateCostMicros, type LlmUsage } from "../core/usage";
import { canUseModelReview, readConfig, type AppConfig } from "./config";
import { insertAttempt, recordSpend, spentToday, utcDay } from "./db";
import type { AppEnv } from "./env";

export const LIMITS = {
  maxMessageChars: 500,
  maxTraineeTurns: 40,
  maxCallMs: 15 * 60_000,
  /**
   * Autosaves accepted per call. The CAD entry also rides along with every
   * message, dispatch and hang-up, so hitting this loses nothing.
   */
  maxCadSaves: 60,
  /**
   * How long a scored call's working state is kept after hang-up, so a retried
   * hang-up or a reload still finds its scorecard. The attempt itself is in D1.
   */
  endedRetainMs: 10 * 60_000,
  /** How long past the call time limit an unfinished call is kept before it is deleted. */
  abandonedRetainMs: 15 * 60_000,
} as const;

interface CallData {
  callId: string;
  scenario: Scenario;
  scenarioHash: string;
  provider: "scripted" | "anthropic";
  model: string | null;
  notice: string | null;
  startedAt: number;
  status: "active" | "ended";
  transcript: Turn[];
  callerState: CallerState;
  cad: CadEntry;
  dispatch: { at: number; cad: CadEntry } | null;
  usage: LlmUsage;
  costMicros: number;
  guardedReplies: number;
  cadSaves: number;
  callerLatenciesMs: number[];
  attemptId: string | null;
  scorecard: Scorecard | null;
}

export type CallError =
  | "not_found"
  | "ended"
  | "busy"
  | "too_long"
  | "turn_limit"
  | "time_limit"
  | "invalid_cad"
  | "cad_limit"
  | "caller_failed";

export type Result<T> = { ok: true; value: T } | { ok: false; error: CallError; message: string };

const KEY = "call";

function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

function fail<T>(error: CallError, message: string): Result<T> {
  return { ok: false, error, message };
}

/**
 * One instance per call. It owns the transcript, the CAD entry and the hidden
 * scenario, so the browser only ever sees what the caller says. Calls are
 * serialized per instance, which keeps turn order and dispatch timing exact
 * without any locking in D1.
 */
export class CallSession extends DurableObject<AppEnv> {
  /** True while waiting on the caller provider; a second message in that window is rejected. */
  private busy = false;
  private readonly config: AppConfig;
  /**
   * The one live copy of this call's state. Every method mutates this object,
   * so a CAD autosave that lands while a caller reply is pending can't be
   * overwritten by the reply's save.
   */
  private cached: CallData | undefined;

  constructor(ctx: DurableObjectState, env: AppEnv) {
    super(ctx, env);
    this.config = readConfig(env);
  }

  async start(input: {
    callId: string;
    scenario: Scenario;
    scenarioHash: string;
    provider: "scripted" | "anthropic";
    notice: string | null;
  }): Promise<PublicCall> {
    const existing = await this.load();
    if (existing) return this.toPublic(existing);

    const data: CallData = {
      callId: input.callId,
      scenario: input.scenario,
      scenarioHash: input.scenarioHash,
      provider: input.provider,
      model: input.provider === "anthropic" ? this.config.anthropic.model : null,
      notice: input.notice,
      startedAt: Date.now(),
      status: "active",
      transcript: [],
      callerState: initialCallerState(),
      cad: emptyCad(),
      dispatch: null,
      usage: emptyUsage(),
      costMicros: 0,
      guardedReplies: 0,
      cadSaves: 0,
      callerLatenciesMs: [],
      attemptId: null,
      scorecard: null,
    };
    await this.save(data);
    // Abandoned calls clean themselves up.
    await this.ctx.storage.setAlarm(data.startedAt + LIMITS.maxCallMs + LIMITS.abandonedRetainMs);
    return this.toPublic(data);
  }

  async view(): Promise<Result<PublicCall>> {
    const data = await this.load();
    return data ? ok(this.toPublic(data)) : fail("not_found", "No such call.");
  }

  /**
   * The trainee says something. `cad`, when given, is the current CAD entry; it
   * is saved with the turn so the browser rarely needs a separate autosave.
   */
  async say(
    text: string,
    cad?: unknown,
  ): Promise<Result<{ heard: Turn; reply: Turn; elapsedMs: number }>> {
    const data = await this.load();
    if (!data) return fail("not_found", "No such call.");
    if (data.status !== "active") return fail("ended", "This call has ended.");
    if (this.busy) return fail("busy", "The caller is still answering.");

    const message = text.trim();
    if (!message) return fail("too_long", "Type something to say to the caller.");
    if (message.length > LIMITS.maxMessageChars) {
      return fail("too_long", `Keep messages under ${LIMITS.maxMessageChars} characters.`);
    }
    const traineeTurns = data.transcript.filter((t) => t.speaker === "trainee").length;
    if (traineeTurns >= LIMITS.maxTraineeTurns) {
      return fail("turn_limit", "This call has reached its message limit. Dispatch and hang up.");
    }
    const elapsed = Date.now() - data.startedAt;
    if (elapsed > LIMITS.maxCallMs) {
      return fail(
        "time_limit",
        "This call has reached its time limit. Hang up to see your scorecard.",
      );
    }

    const heard: Turn = { speaker: "trainee", text: message, at: elapsed };
    data.transcript.push(heard);
    if (cad !== undefined) {
      // A bad CAD entry must not cost the trainee their message; the autosave reports it.
      const parsed = CadEntrySchema.safeParse(cad);
      if (parsed.success) data.cad = parsed.data;
    }

    this.busy = true;
    const t0 = Date.now();
    try {
      const provider = this.caller(data);
      let raw = "";
      let refused = false;
      try {
        const reply = await provider.reply({
          scenario: data.scenario,
          transcript: data.transcript,
          state: data.callerState,
        });
        raw = reply.text;
        refused = reply.refused ?? false;
        data.callerState = reply.state;
        if (reply.usage) await this.addUsage(data, reply.usage);
      } catch (err) {
        console.error("caller provider failed", err);
        // Keep the call going with an in-character line rather than surfacing an error mid-call.
        refused = true;
      }

      const guarded = guardCallerReply(raw, data.scenario, {
        refused,
        fallbackIndex: data.guardedReplies,
      });
      const turn: Turn = { speaker: "caller", text: guarded.text, at: Date.now() - data.startedAt };
      if (guarded.violation) {
        turn.guarded = guarded.violation;
        data.guardedReplies += 1;
      }
      data.transcript.push(turn);
      data.callerLatenciesMs.push(Date.now() - t0);
      await this.save(data);
      return ok({ heard, reply: publicTurn(turn), elapsedMs: turn.at });
    } finally {
      this.busy = false;
    }
  }

  /** Autosave from the browser. Capped per call; see LIMITS.maxCadSaves. */
  async updateCad(cad: unknown): Promise<Result<CadEntry>> {
    const data = await this.load();
    if (!data) return fail("not_found", "No such call.");
    if (data.status !== "active") return fail("ended", "This call has ended.");
    if (data.cadSaves >= LIMITS.maxCadSaves) {
      return fail(
        "cad_limit",
        "Autosave is paused for this call. Your CAD entry is still sent with each message, dispatch and hang-up.",
      );
    }
    const parsed = CadEntrySchema.safeParse(cad);
    if (!parsed.success) return fail("invalid_cad", "The CAD entry has invalid fields.");
    data.cad = parsed.data;
    data.cadSaves += 1;
    await this.save(data);
    return ok(data.cad);
  }

  async dispatch(cad: unknown): Promise<Result<{ dispatchedAtMs: number }>> {
    const data = await this.load();
    if (!data) return fail("not_found", "No such call.");
    if (data.status !== "active") return fail("ended", "This call has ended.");
    const parsed = CadEntrySchema.safeParse(cad);
    if (!parsed.success) return fail("invalid_cad", "The CAD entry has invalid fields.");
    data.cad = parsed.data;
    // The first dispatch is the one that counts; later presses only save the CAD entry.
    data.dispatch ??= { at: Date.now() - data.startedAt, cad: data.cad };
    await this.save(data);
    return ok({ dispatchedAtMs: data.dispatch.at });
  }

  async hangUp(cad: unknown): Promise<Result<{ attemptId: string; scorecard: Scorecard }>> {
    let data = await this.load();
    if (!data) return fail("not_found", "No such call.");
    if (data.status === "ended" && data.attemptId && data.scorecard) {
      return ok({ attemptId: data.attemptId, scorecard: data.scorecard });
    }
    if (this.busy) return fail("busy", "The caller is still answering.");
    this.busy = true;
    try {
      if (cad !== undefined) {
        const parsed = CadEntrySchema.safeParse(cad);
        if (!parsed.success) return fail("invalid_cad", "The CAD entry has invalid fields.");
        data.cad = parsed.data;
      }
      const endedAt = Math.min(Date.now() - data.startedAt, LIMITS.maxCallMs);
      const base = scoreCall({
        scenario: data.scenario,
        transcript: data.transcript,
        cad: data.cad,
        dispatch: data.dispatch,
        endedAt,
      });
      const review = await this.review(data);
      const scorecard: Scorecard = { ...base, review };
      const attemptId = crypto.randomUUID();

      const latencies = data.callerLatenciesMs;
      await insertAttempt(this.env.DB, {
        id: attemptId,
        scenarioId: data.scenario.id,
        scenarioHash: data.scenarioHash,
        callerProvider: data.provider,
        callerModel: data.model,
        startedAt: data.startedAt,
        endedAt: data.startedAt + endedAt,
        dispatchMs: data.dispatch?.at ?? null,
        scorecard,
        transcript: data.transcript,
        cad: data.cad,
        traineeTurns: data.transcript.filter((t) => t.speaker === "trainee").length,
        guardedReplies: data.guardedReplies,
        usage: data.usage,
        costMicros: data.costMicros,
        callerLatencyMsAvg: latencies.length
          ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
          : null,
      });

      data = { ...data, status: "ended", attemptId, scorecard };
      await this.save(data);
      // The attempt is in D1 now; keep the working state only briefly.
      await this.ctx.storage.setAlarm(Date.now() + LIMITS.endedRetainMs);
      return ok({ attemptId, scorecard });
    } finally {
      this.busy = false;
    }
  }

  /** Deletes everything this call stored. Nothing is rescheduled, so the object goes idle for good. */
  override async alarm(): Promise<void> {
    this.cached = undefined;
    await this.ctx.storage.deleteAll();
  }

  private caller(data: CallData): CallerProvider {
    const { apiKey, model, refusalFallback } = this.config.anthropic;
    if (data.provider === "anthropic" && apiKey) {
      return new AnthropicCaller({ apiKey, model, refusalFallback });
    }
    return new ScriptedCaller();
  }

  private async review(data: CallData): Promise<ReviewResult> {
    const { apiKey, reviewModel, refusalFallback } = this.config.anthropic;
    let reviewer: RubricReviewer = new SkippedReviewer();
    if (apiKey && canUseModelReview(this.config, await spentToday(this.env.DB, utcDay()))) {
      reviewer = new AnthropicReviewer({ apiKey, model: reviewModel, refusalFallback });
    }
    try {
      const result = await reviewer.review({
        scenario: data.scenario,
        transcript: data.transcript,
      });
      if (result.usage) await this.addUsage(data, result.usage);
      return result;
    } catch (err) {
      console.error("rubric review failed", err);
      const skipped = await new SkippedReviewer().review({ scenario: data.scenario });
      return {
        ...skipped,
        status: "failed",
        reviewer: reviewer.name,
        note: "Rubric review failed for this call.",
      };
    }
  }

  private async addUsage(data: CallData, usage: LlmUsage): Promise<void> {
    const cost = estimateCostMicros(usage, this.config.prices);
    data.usage = addUsage(data.usage, usage);
    data.costMicros += cost;
    await recordSpend(this.env.DB, utcDay(), usage, cost);
  }

  private async load(): Promise<CallData | undefined> {
    this.cached ??= await this.ctx.storage.get<CallData>(KEY);
    return this.cached;
  }

  private async save(data: CallData): Promise<void> {
    this.cached = data;
    await this.ctx.storage.put(KEY, data);
  }

  private toPublic(data: CallData): PublicCall {
    return {
      callId: data.callId,
      status: data.status,
      provider: data.provider,
      notice: data.notice,
      startedAt: data.startedAt,
      elapsedMs: Date.now() - data.startedAt,
      transcript: data.transcript.map(publicTurn),
      cad: data.cad,
      dispatchedAtMs: data.dispatch?.at ?? null,
      attemptId: data.attemptId,
      limits: {
        maxMessageChars: LIMITS.maxMessageChars,
        maxTraineeTurns: LIMITS.maxTraineeTurns,
        maxCallMs: LIMITS.maxCallMs,
      },
    };
  }
}

/** Strips internal fields before a turn leaves the Durable Object. */
function publicTurn(turn: Turn): Turn {
  return { speaker: turn.speaker, text: turn.text, at: turn.at };
}
