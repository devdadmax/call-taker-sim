import type { Scenario } from "../scenario";
import type { Turn } from "../transcript";
import type { LlmUsage } from "../usage";

export type ReviewRating = "met" | "partly" | "not_met";

export interface ReviewItemResult {
  id: string;
  label: string;
  guidance: string;
  rating: ReviewRating | null;
  comment: string;
  /** A trainee line quoted as evidence. Only kept if it really appears in the transcript. */
  evidence: string;
}

export interface ReviewResult {
  status: "skipped" | "completed" | "failed";
  reviewer: string;
  note: string;
  items: ReviewItemResult[];
  usage?: LlmUsage;
}

/**
 * Judges the soft rubric items. Advisory only: its output is shown beside the
 * scorecard and never changes the score.
 */
export interface RubricReviewer {
  readonly name: string;
  review(input: { scenario: Scenario; transcript: readonly Turn[] }): Promise<ReviewResult>;
}

export function unratedItems(scenario: Scenario): ReviewItemResult[] {
  return scenario.rubric.review.map((r) => ({
    id: r.id,
    label: r.label,
    guidance: r.guidance,
    rating: null,
    comment: "",
    evidence: "",
  }));
}

export class SkippedReviewer implements RubricReviewer {
  readonly name = "none";

  constructor(
    private readonly note = "These items are not scored. Use them to review your own call against the guidance.",
  ) {}

  async review({ scenario }: { scenario: Scenario }): Promise<ReviewResult> {
    return {
      status: "skipped",
      reviewer: this.name,
      note: this.note,
      items: unratedItems(scenario),
    };
  }
}
