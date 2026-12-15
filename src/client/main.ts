import { h } from "./dom";
import { renderCall } from "./views/call";
import { renderHome } from "./views/home";
import { renderRubric } from "./views/rubric";
import { renderScorecard } from "./views/scorecard";

export type Cleanup = () => void;

const root = document.getElementById("app");
let cleanup: Cleanup | undefined;

export function navigate(hash: string): void {
  if (location.hash === hash) void render();
  else location.hash = hash;
}

async function render(): Promise<void> {
  if (!root) return;
  cleanup?.();
  cleanup = undefined;
  const hash = location.hash.replace(/^#/, "") || "/";
  const [, view = "", param = "", extra] = hash.split("/");
  window.scrollTo(0, 0);
  try {
    if (view === "call" && param)
      cleanup = await renderCall(root, { scenarioId: param, ...(extra ? { callId: extra } : {}) });
    else if (view === "attempt" && param) await renderScorecard(root, param);
    else if (view === "rubric") await renderRubric(root);
    else await renderHome(root);
  } catch (err) {
    root.replaceChildren(
      h(
        "section",
        { class: "panel error-panel", role: "alert" },
        h("h2", {}, "Something went wrong"),
        h("p", {}, err instanceof Error ? err.message : String(err)),
        h("p", {}, h("a", { href: "#/" }, "Back to the call list")),
      ),
    );
  }
  root.querySelector<HTMLElement>("[data-autofocus]")?.focus();
}

window.addEventListener("hashchange", () => void render());
void render();
