import { api } from "../api";
import { h } from "../dom";

const DIFFICULTY: Record<string, string> = { intro: "Intro", standard: "Standard", hard: "Hard" };

export async function renderHome(root: HTMLElement): Promise<void> {
  root.replaceChildren(h("p", { class: "loading" }, "Loading calls..."));
  const { scenarios, caller } = await api.scenarios();

  root.replaceChildren(
    h(
      "section",
      { class: "intro" },
      h("h1", {}, "Practice taking a 911 call"),
      h(
        "p",
        {},
        "A simulated caller is on the line. Talk to them by typing, fill in the CAD entry as you go, send the call to dispatch when you have enough, and hang up to see your scorecard.",
      ),
      h(
        "p",
        { class: "muted" },
        "Each call is graded on the same published checks: location first, location verified, callback number, incident type, scene safety and time to dispatch, plus a few scenario-specific instructions. ",
        h("a", { href: "#/rubric" }, "See how calls are scored."),
      ),
      h(
        "p",
        { class: "muted", id: "caller-note" },
        caller === "scripted"
          ? "The caller is scripted: it answers from the scenario file by matching keywords in what you type, at most two questions per message. Plain, direct questions work best."
          : "The caller is played by a language model following the scenario file, so the same call can go differently each time.",
      ),
    ),
    h(
      "section",
      { "aria-labelledby": "calls-heading" },
      h("h2", { id: "calls-heading" }, "Incoming calls"),
      h(
        "ul",
        { class: "call-list" },
        scenarios.map((s, i) =>
          h(
            "li",
            { class: "call-card", "data-scenario": s.id },
            h(
              "div",
              { class: "call-card-meta" },
              h(
                "span",
                { class: `badge badge-${s.difficulty}` },
                DIFFICULTY[s.difficulty] ?? s.difficulty,
              ),
              h("span", { class: "muted" }, s.callerBehavior),
            ),
            h("p", { class: "call-card-teaser" }, s.teaser),
            h(
              "a",
              {
                class: "button",
                href: `#/call/${s.id}`,
                "aria-label": `Take call ${i + 1}: ${s.teaser}`,
                ...(i === 0 ? { "data-autofocus": true } : {}),
              },
              "Take this call",
            ),
          ),
        ),
      ),
    ),
  );
}
