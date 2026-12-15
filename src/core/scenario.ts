import { z } from "zod";
import { HAZARD_CODES, INCIDENT_CODES } from "./cad";
import { INTENTS, type Intent } from "./intents";

const nonEmpty = z.string().trim().min(1);
const lines = z.array(nonEmpty).min(1);

const PatternSchema = nonEmpty.refine(
  (p) => {
    try {
      new RegExp(p, "i");
      return true;
    } catch {
      return false;
    }
  },
  { message: "must be a valid regular expression" },
);

const ScriptLinesSchema = z
  .object(
    Object.fromEntries(INTENTS.map((i) => [i, lines.optional()])) as Record<
      Intent,
      z.ZodOptional<typeof lines>
    >,
  )
  .strict();

export const ScenarioSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/, "lowercase letters, digits and dashes only"),
    title: nonEmpty,
    /** Shown before the call. Must not give away the nature of the call. */
    teaser: nonEmpty,
    severity: z.enum(["low", "medium", "high", "critical"]),
    difficulty: z.enum(["intro", "standard", "hard"]),
    callerBehavior: nonEmpty,
    license: z.string().default("CC-BY-4.0"),
    caller: z
      .object({
        name: nonEmpty,
        persona: nonEmpty,
        speechStyle: nonEmpty,
        /** Extra direction for a model-driven caller, such as when to reveal a correction. */
        notes: z.string().default(""),
      })
      .strict(),
    /** The full truth of the incident. Hidden from the trainee until the debrief. */
    situation: nonEmpty,
    facts: z
      .object({
        location: z
          .object({
            address: nonEmpty,
            city: nonEmpty,
            notes: z.string().default(""),
            /**
             * Every token must appear in the CAD location for the address check to
             * pass. Alternatives are separated with "|".
             */
            matchTokens: z.array(nonEmpty).min(1),
          })
          .strict(),
        callback: z.string().regex(/^\d{3}-\d{3}-\d{4}$/, "use the form 555-555-0123"),
        incidentTypes: z.array(z.enum(INCIDENT_CODES)).min(1),
        priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
        /** null when the caller cannot know, in which case the patient-count check is skipped. */
        patients: z.number().int().min(0).nullable(),
        hazards: z.array(z.enum(HAZARD_CODES)),
      })
      .strict(),
    script: z
      .object({
        lines: ScriptLinesSchema,
        reactions: z
          .array(
            z
              .object({
                id: z.string().regex(/^[a-z0-9-]+$/),
                patterns: z.array(PatternSchema).min(1),
                lines,
              })
              .strict(),
          )
          .default([]),
        fallback: lines,
      })
      .strict(),
    rubric: z
      .object({
        dispatchWithinSeconds: z.number().int().positive(),
        instructions: z
          .array(
            z
              .object({
                id: z.string().regex(/^[a-z0-9-]+$/),
                label: nonEmpty,
                patterns: z.array(PatternSchema).min(1),
                weight: z.number().int().min(1).max(20),
              })
              .strict(),
          )
          .default([]),
        review: z
          .array(
            z
              .object({
                id: z.string().regex(/^[a-z0-9-]+$/),
                label: nonEmpty,
                guidance: nonEmpty,
              })
              .strict(),
          )
          .default([]),
      })
      .strict(),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (!s.script.lines.location) {
      ctx.addIssue({
        code: "custom",
        path: ["script", "lines", "location"],
        message: "every scenario needs location lines",
      });
    }
    if (!s.script.lines.callback) {
      ctx.addIssue({
        code: "custom",
        path: ["script", "lines", "callback"],
        message: "every scenario needs callback lines",
      });
    }
    const callbackLine = (s.script.lines.callback ?? []).join(" ");
    const digits = s.facts.callback.replace(/\D/g, "");
    if (callbackLine && !callbackLine.replace(/\D/g, "").includes(digits.slice(-7))) {
      ctx.addIssue({
        code: "custom",
        path: ["script", "lines", "callback"],
        message: "callback lines must include the scenario callback number",
      });
    }
  });

export type Scenario = z.infer<typeof ScenarioSchema>;
export type ScenarioInput = z.input<typeof ScenarioSchema>;

/** Fields that are safe to show before the call is answered. */
export interface ScenarioSummary {
  id: string;
  teaser: string;
  difficulty: Scenario["difficulty"];
  callerBehavior: string;
}

export function summarize(s: Scenario): ScenarioSummary {
  return { id: s.id, teaser: s.teaser, difficulty: s.difficulty, callerBehavior: s.callerBehavior };
}

export function parseScenario(input: unknown): Scenario {
  return ScenarioSchema.parse(input);
}
