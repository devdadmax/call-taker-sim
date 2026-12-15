import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import {
  createAnthropicClient,
  usageFromResponse,
  type AnthropicClientOptions,
} from "../caller/anthropic";
import type { Scenario } from "../scenario";
import type { Turn } from "../transcript";
import { unratedItems, type ReviewResult, type RubricReviewer } from "./types";

const ReviewOutputSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      rating: z.enum(["met", "partly", "not_met"]),
      evidence: z.string(),
      comment: z.string(),
    }),
  ),
});

const SYSTEM = `You review practice 911 calls taken by dispatcher applicants in a text-based simulator. You are given a transcript and a short list of rubric items. Rate each item independently as "met", "partly" or "not_met".

- Judge only what the call-taker wrote. The caller is simulated.
- For evidence, copy one call-taker line from the transcript exactly, or leave it empty if nothing applies.
- Keep each comment to one or two sentences, specific and constructive, addressed to the call-taker as "you".
- This is text mode: do not penalize typos or brevity.`;

function formatTranscript(transcript: readonly Turn[]): string {
  return transcript
    .map(
      (t) =>
        `[${Math.round(t.at / 1000)}s] ${t.speaker === "trainee" ? "CALL-TAKER" : "CALLER"}: ${t.text}`,
    )
    .join("\n");
}

function outputSchema(ids: string[]): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["items"],
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "rating", "evidence", "comment"],
          properties: {
            id: { type: "string", enum: ids },
            rating: { type: "string", enum: ["met", "partly", "not_met"] },
            evidence: { type: "string" },
            comment: { type: "string" },
          },
        },
      },
    },
  };
}

export class AnthropicReviewer implements RubricReviewer {
  readonly name = "anthropic";
  readonly model: string;
  private readonly client: Anthropic;

  constructor(opts: AnthropicClientOptions) {
    this.model = opts.model;
    this.client = createAnthropicClient(opts);
  }

  async review({
    scenario,
    transcript,
  }: {
    scenario: Scenario;
    transcript: readonly Turn[];
  }): Promise<ReviewResult> {
    const items = unratedItems(scenario);
    if (items.length === 0 || !transcript.some((t) => t.speaker === "trainee")) {
      return { status: "skipped", reviewer: this.name, note: "Nothing to review.", items };
    }

    const rubric = scenario.rubric.review
      .map((r) => `- ${r.id}: ${r.label}. ${r.guidance}`)
      .join("\n");
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 4096,
      system: SYSTEM,
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: outputSchema(items.map((i) => i.id)) },
      },
      messages: [
        {
          role: "user",
          content: `Situation (known to the caller, not the call-taker):\n${scenario.situation}\n\nRubric items:\n${rubric}\n\nTranscript:\n${formatTranscript(transcript)}`,
        },
      ],
    });
    const usage = usageFromResponse(response.usage);

    if (response.stop_reason === "refusal") {
      return {
        status: "failed",
        reviewer: this.name,
        note: "The reviewer declined this transcript.",
        items,
        usage,
      };
    }
    const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    let parsed: z.infer<typeof ReviewOutputSchema>;
    try {
      parsed = ReviewOutputSchema.parse(JSON.parse(text));
    } catch {
      return {
        status: "failed",
        reviewer: this.name,
        note: "The reviewer returned an unreadable result.",
        items,
        usage,
      };
    }

    const traineeLines = transcript.filter((t) => t.speaker === "trainee").map((t) => t.text);
    for (const item of items) {
      const found = parsed.items.find((p) => p.id === item.id);
      if (!found) continue;
      item.rating = found.rating;
      item.comment = found.comment.trim();
      const quote = found.evidence.trim();
      // Models sometimes paraphrase while claiming to quote; drop anything we can't find verbatim.
      item.evidence = quote && traineeLines.some((line) => line.includes(quote)) ? quote : "";
    }
    return {
      status: "completed",
      reviewer: this.name,
      note: `Reviewed by ${this.model}. Advisory only; it does not change the score.`,
      items,
      usage,
    };
  }
}
