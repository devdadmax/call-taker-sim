import type { CheckResult, Scorecard } from "../../core/scoring";
import type { ReviewItemResult } from "../../core/review/types";
import type { Turn } from "../../core/transcript";
import { api } from "../api";
import { h } from "../dom";
import { clock, seconds } from "../format";

const CATEGORY_LABELS: Record<CheckResult["category"], string> = {
  location: "Location",
  information: "Information",
  safety: "Scene safety",
  dispatch: "Dispatch",
  instructions: "Scenario instructions",
};

const STATUS_LABELS: Record<CheckResult["status"], string> = {
  pass: "Pass",
  fail: "Miss",
  skipped: "N/A",
};

const RATING_LABELS: Record<NonNullable<ReviewItemResult["rating"]>, string> = {
  met: "Met",
  partly: "Partly",
  not_met: "Not met",
};

function checkRow(c: CheckResult): HTMLLIElement {
  return h(
    "li",
    { class: `check check-${c.status}`, "data-check": c.id },
    h("span", { class: `pill pill-${c.status}` }, STATUS_LABELS[c.status]),
    h(
      "div",
      { class: "check-body" },
      h(
        "p",
        { class: "check-label" },
        c.label,
        c.critical ? h("span", { class: "badge badge-critical" }, "critical") : null,
        h(
          "span",
          { class: "check-points muted" },
          c.status === "skipped"
            ? "not counted"
            : `${c.status === "pass" ? c.weight : 0}/${c.weight}`,
        ),
      ),
      h("p", { class: "check-detail" }, c.detail),
      c.evidence ? h("blockquote", { class: "evidence" }, c.evidence) : null,
    ),
  );
}

function reviewSection(card: Scorecard): HTMLElement {
  const { review } = card;
  return h(
    "section",
    { class: "panel", "aria-labelledby": "review-heading" },
    h("h2", { id: "review-heading" }, "Review items"),
    h("p", { class: "muted", id: "review-note" }, review.note),
    h(
      "ul",
      { class: "review-list" },
      review.items.map((item) =>
        h(
          "li",
          { class: "review-item" },
          h(
            "p",
            { class: "check-label" },
            item.label,
            h(
              "span",
              { class: `pill pill-${item.rating ?? "unrated"}` },
              item.rating ? RATING_LABELS[item.rating] : "Self-review",
            ),
          ),
          h("p", { class: "muted" }, item.guidance),
          item.comment ? h("p", {}, item.comment) : null,
          item.evidence ? h("blockquote", { class: "evidence" }, item.evidence) : null,
        ),
      ),
    ),
  );
}

function debriefSection(card: Scorecard): HTMLElement {
  const d = card.debrief;
  const row = (label: string, value: string) => [h("dt", {}, label), h("dd", {}, value)];
  return h(
    "section",
    { class: "panel", "aria-labelledby": "debrief-heading" },
    h("h2", { id: "debrief-heading" }, "What was really going on"),
    h("p", {}, d.situation),
    h(
      "dl",
      { class: "facts" },
      row("Call", `${d.title} (severity: ${d.severity})`),
      row("Location", d.location),
      row("Callback", d.callback),
      row("Incident type", d.incidentTypes.join(" or ")),
      row("Priority", String(d.priority)),
      row("Patients", d.patients === null ? "Unknown to the caller" : String(d.patients)),
      row("Hazards", d.hazards.length ? d.hazards.join(", ") : "None"),
    ),
  );
}

function transcriptSection(turns: Turn[]): HTMLElement {
  return h(
    "section",
    { class: "panel", "aria-labelledby": "transcript-heading" },
    h("h2", { id: "transcript-heading" }, "Transcript"),
    turns.length === 0
      ? h("p", { class: "muted" }, "Nothing was said on this call.")
      : h(
          "ol",
          { class: "transcript transcript-static" },
          turns.map((t) =>
            h(
              "li",
              { class: `turn turn-${t.speaker}` },
              h("span", { class: "turn-who" }, t.speaker === "trainee" ? "You" : "Caller"),
              h("span", { class: "turn-time" }, clock(t.at)),
              h("p", { class: "turn-text" }, t.text),
            ),
          ),
        ),
  );
}

export async function renderScorecard(root: HTMLElement, attemptId: string): Promise<void> {
  root.replaceChildren(h("p", { class: "loading" }, "Loading scorecard..."));
  const { attempt } = await api.attempt(attemptId);
  const card = attempt.scorecard;
  const categories = [...new Set(card.checks.map((c) => c.category))];

  root.replaceChildren(
    h(
      "section",
      { class: `panel score-summary band-${card.band}`, "aria-labelledby": "score-heading" },
      h("p", { class: "eyebrow" }, "Scorecard"),
      h(
        "h1",
        { id: "score-heading" },
        h("span", { class: "score", id: "score" }, String(card.score)),
        h("span", { class: "score-of" }, "/100"),
        h("span", { class: "band", id: "band" }, card.bandLabel),
      ),
      card.criticalMisses.length
        ? h(
            "p",
            { class: "critical", id: "critical-misses" },
            "Critical misses: ",
            card.criticalMisses.join(", "),
          )
        : null,
      h(
        "p",
        { class: "muted" },
        `Call length ${seconds(card.timing.callSeconds)}. `,
        card.timing.dispatchSeconds === null
          ? "Never dispatched."
          : `Dispatched at ${seconds(card.timing.dispatchSeconds)} (target ${seconds(card.timing.targetSeconds)}).`,
        ` ${card.earned} of ${card.possible} points.`,
      ),
      h(
        "p",
        { class: "actions" },
        h(
          "a",
          { class: "button", href: `#/call/${card.scenarioId}`, "data-autofocus": true },
          "Try this call again",
        ),
        h("a", { class: "button button-secondary", href: "#/" }, "Take another call"),
      ),
    ),
    h(
      "section",
      { class: "panel", "aria-labelledby": "checks-heading" },
      h("h2", { id: "checks-heading" }, "Checks"),
      categories.map((cat) =>
        h(
          "div",
          { class: "check-group" },
          h("h3", {}, CATEGORY_LABELS[cat]),
          h("ul", { class: "checks" }, card.checks.filter((c) => c.category === cat).map(checkRow)),
        ),
      ),
    ),
    reviewSection(card),
    debriefSection(card),
    transcriptSection(attempt.transcript),
  );
}
