import { api } from "../api";
import { h } from "../dom";

export async function renderRubric(root: HTMLElement): Promise<void> {
  root.replaceChildren(h("p", { class: "loading" }, "Loading..."));
  const { checks, bands, modelReview } = await api.rubric();
  root.replaceChildren(
    h(
      "section",
      { class: "panel prose" },
      h("h1", {}, "How calls are scored"),
      h(
        "p",
        {},
        "Every call is graded by fixed rules over your CAD entry and the transcript, so the same call always gets the same score. Each scenario also adds a few instruction checks (for example, telling a caller to stay out of a burning house). Those are listed in the scenario's file in the project repository and appear on your scorecard.",
      ),
      h(
        "p",
        {},
        "Your score is points earned divided by points possible. Missing a check marked critical caps the result at ",
        h("strong", {}, bands["needs-work"] ?? "Needs work"),
        " regardless of points.",
      ),
      h(
        "table",
        { class: "rubric-table" },
        h(
          "thead",
          {},
          h("tr", {}, h("th", {}, "Check"), h("th", {}, "Points"), h("th", {}, "What it means")),
        ),
        h(
          "tbody",
          {},
          checks.map((c) =>
            h(
              "tr",
              {},
              h(
                "td",
                {},
                c.label,
                c.critical ? h("span", { class: "badge badge-critical" }, "critical") : null,
              ),
              h("td", { class: "num" }, c.weight),
              h("td", {}, c.description),
            ),
          ),
        ),
      ),
      h(
        "p",
        { class: "muted" },
        "Softer skills (staying calm, taking control, persistence with a reluctant caller) are listed as review items on each scorecard. ",
        modelReview
          ? "They get an advisory rating from a language model, shown beside the score; they never change it."
          : "They are not scored: use them to review your own call against the guidance.",
      ),
      h("p", {}, h("a", { class: "button", href: "#/" }, "Back to calls")),
    ),
  );
}
