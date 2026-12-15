export type Speaker = "trainee" | "caller";

export interface Turn {
  speaker: Speaker;
  text: string;
  /** Milliseconds since the call was answered. */
  at: number;
  /** Set when the caller guard replaced a provider reply. Never shown to the trainee. */
  guarded?: string;
}
