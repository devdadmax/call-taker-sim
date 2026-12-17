import type { PublicCall } from "../../core/api-types";
import type { CadEntry } from "../../core/cad";
import { HAZARDS, INCIDENT_TYPES, PRIORITIES } from "../../core/cad-reference";
import type { Turn } from "../../core/transcript";
import { api, ApiRequestError } from "../api";
import { h } from "../dom";
import { clock } from "../format";
import type { Cleanup } from "../main";
import { navigate } from "../main";

/**
 * Autosave waits for a pause in typing. It only exists so a reload doesn't
 * lose the CAD entry: every message, dispatch and hang-up carries the entry too.
 */
const SAVE_DELAY_MS = 2500;
const HANGUP_CONFIRM_MS = 4000;

function cadForm(): HTMLFormElement {
  const field = (id: string, label: string, control: HTMLElement, hint?: string) =>
    h(
      "div",
      { class: "field" },
      h("label", { for: id }, label),
      control,
      hint ? h("span", { class: "hint", id: `${id}-hint` }, hint) : null,
    );

  return h(
    "form",
    { class: "cad", id: "cad", "aria-labelledby": "cad-heading", novalidate: true },
    h("h2", { id: "cad-heading" }, "CAD entry"),
    field(
      "cad-location",
      "Location",
      h("input", { id: "cad-location", name: "location", autocomplete: "off", maxlength: 200 }),
      "Address, or road and mile marker",
    ),
    field(
      "cad-location-notes",
      "Location notes",
      h("input", {
        id: "cad-location-notes",
        name: "locationNotes",
        autocomplete: "off",
        maxlength: 300,
      }),
      "Unit, cross street, landmark",
    ),
    h(
      "div",
      { class: "field-row" },
      field(
        "cad-type",
        "Incident type",
        h(
          "select",
          { id: "cad-type", name: "incidentType" },
          h("option", { value: "" }, "Select..."),
          INCIDENT_TYPES.map((t) => h("option", { value: t.code }, t.label)),
        ),
      ),
      field(
        "cad-priority",
        "Priority",
        h(
          "select",
          { id: "cad-priority", name: "priority" },
          h("option", { value: "" }, "Select..."),
          PRIORITIES.map((p) => h("option", { value: p.value }, p.label)),
        ),
      ),
    ),
    h(
      "div",
      { class: "field-row" },
      field(
        "cad-callback",
        "Callback number",
        h("input", {
          id: "cad-callback",
          name: "callbackNumber",
          type: "tel",
          autocomplete: "off",
          maxlength: 40,
        }),
      ),
      field(
        "cad-patients",
        "Patients",
        h("input", {
          id: "cad-patients",
          name: "patientCount",
          type: "number",
          min: 0,
          max: 99,
          inputmode: "numeric",
        }),
      ),
    ),
    field(
      "cad-caller",
      "Caller name",
      h("input", { id: "cad-caller", name: "callerName", autocomplete: "off", maxlength: 100 }),
    ),
    h(
      "fieldset",
      { class: "hazards" },
      h("legend", {}, "Hazards"),
      HAZARDS.map((hz) =>
        h(
          "label",
          { class: "checkbox" },
          h("input", { type: "checkbox", name: "hazards", value: hz.code }),
          " ",
          hz.label,
        ),
      ),
    ),
    field(
      "cad-narrative",
      "Narrative",
      h("textarea", { id: "cad-narrative", name: "narrative", rows: 4, maxlength: 4000 }),
    ),
    h("p", { class: "save-status muted", id: "cad-status", "aria-live": "polite" }),
  );
}

function readCad(form: HTMLFormElement): CadEntry {
  const data = new FormData(form);
  const text = (name: string) => String(data.get(name) ?? "").trim();
  const priority = Number(text("priority"));
  const patients = text("patientCount");
  return {
    location: text("location"),
    locationNotes: text("locationNotes"),
    incidentType: text("incidentType") as CadEntry["incidentType"],
    priority: priority === 1 || priority === 2 || priority === 3 ? priority : null,
    callbackNumber: text("callbackNumber"),
    callerName: text("callerName"),
    patientCount:
      patients === "" ? null : Math.max(0, Math.min(99, Math.trunc(Number(patients)) || 0)),
    hazards: data.getAll("hazards").map(String) as CadEntry["hazards"],
    narrative: text("narrative"),
  };
}

function fillCad(form: HTMLFormElement, cad: CadEntry): void {
  const set = (name: string, value: string) => {
    const el = form.elements.namedItem(name);
    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement
    ) {
      el.value = value;
    }
  };
  set("location", cad.location);
  set("locationNotes", cad.locationNotes);
  set("incidentType", cad.incidentType);
  set("priority", cad.priority === null ? "" : String(cad.priority));
  set("callbackNumber", cad.callbackNumber);
  set("callerName", cad.callerName);
  set("patientCount", cad.patientCount === null ? "" : String(cad.patientCount));
  set("narrative", cad.narrative);
  for (const box of form.querySelectorAll<HTMLInputElement>('input[name="hazards"]')) {
    box.checked = cad.hazards.includes(box.value as CadEntry["hazards"][number]);
  }
}

function turnItem(turn: Turn): HTMLLIElement {
  const you = turn.speaker === "trainee";
  return h(
    "li",
    { class: `turn turn-${turn.speaker}` },
    h("span", { class: "turn-who" }, you ? "You" : "Caller"),
    h("span", { class: "turn-time" }, clock(turn.at)),
    h("p", { class: "turn-text" }, turn.text),
  );
}

export async function renderCall(
  root: HTMLElement,
  { scenarioId, callId }: { scenarioId: string; callId?: string },
): Promise<Cleanup> {
  let call: PublicCall | null = callId ? (await api.getCall(callId)).call : null;
  if (call?.status === "ended" && call.attemptId) {
    navigate(`#/attempt/${call.attemptId}`);
    return () => {};
  }

  const timers: number[] = [];
  let saveTimer: number | undefined;
  /** The CAD entry the server has, as JSON, so unchanged entries are not re-sent. */
  let savedCad = "";
  let autosaveOn = true;
  let hangupArmed: number | undefined;
  let clockOffset = 0;

  const status = h("span", { class: "status", id: "call-status" }, "Incoming call");
  const timer = h("span", { class: "timer", id: "call-timer", "aria-label": "Call time" }, "0:00");
  const dispatchState = h(
    "span",
    { class: "dispatch-state", id: "dispatch-state" },
    "Not dispatched",
  );
  const notice = h("p", { class: "notice", role: "status", hidden: true });
  const errorLine = h("p", { class: "error", role: "alert", id: "call-error" });
  const log = h("ol", {
    class: "transcript",
    id: "transcript",
    role: "log",
    "aria-live": "polite",
    "aria-label": "Call transcript",
  });
  const typing = h(
    "p",
    { class: "typing muted", hidden: true, "aria-hidden": "true" },
    "Caller is talking...",
  );
  const message = h("textarea", {
    id: "message",
    rows: 2,
    maxlength: 500,
    "aria-label": "Say to caller",
    placeholder: "Type what you say to the caller, then press Enter",
    disabled: true,
  });
  const sendButton = h("button", { type: "submit", class: "button", disabled: true }, "Send");
  const composer = h("form", { class: "composer", id: "composer" }, message, sendButton);
  const form = cadForm();
  const cadStatus = form.querySelector<HTMLElement>("#cad-status");
  const dispatchButton = h(
    "button",
    { type: "button", class: "button button-dispatch", id: "dispatch", disabled: true },
    "Send to dispatch",
  );
  const hangupButton = h(
    "button",
    { type: "button", class: "button button-danger", id: "hangup", disabled: true },
    "Hang up",
  );
  const answerButton = h(
    "button",
    { type: "button", class: "button button-answer", id: "answer", "data-autofocus": true },
    "Answer",
  );

  const answerPanel = h(
    "section",
    { class: "panel ringing", id: "ringing" },
    h("p", { class: "ringing-title" }, "Incoming 911 call"),
    h(
      "p",
      { class: "muted" },
      "The clock starts when you answer. Talk and type at the same time: the CAD entry is graded too.",
    ),
    answerButton,
  );

  const console_ = h(
    "div",
    { class: "console", hidden: true, id: "console" },
    h(
      "section",
      { class: "panel line", "aria-label": "Phone line" },
      log,
      typing,
      composer,
      h(
        "p",
        { class: "hint" },
        "Enter sends. Shift+Enter adds a line. Alt+1 jumps here, Alt+2 jumps to CAD.",
      ),
    ),
    h("section", { class: "panel" }, form),
  );

  root.replaceChildren(
    h(
      "div",
      { class: "callbar" },
      h("div", { class: "callbar-left" }, status, timer, dispatchState),
      h("div", { class: "callbar-right" }, dispatchButton, hangupButton),
    ),
    notice,
    errorLine,
    answerPanel,
    console_,
  );

  const showError = (err: unknown) => {
    errorLine.textContent =
      err instanceof ApiRequestError || err instanceof Error ? err.message : String(err);
  };

  const elapsed = () => Date.now() - clockOffset;

  const startClock = () => {
    timers.push(window.setInterval(() => (timer.textContent = clock(elapsed())), 250));
  };

  const goLive = (c: PublicCall) => {
    call = c;
    clockOffset = Date.now() - c.elapsedMs;
    history.replaceState(null, "", `#/call/${scenarioId}/${c.callId}`);
    answerPanel.hidden = true;
    console_.hidden = false;
    status.textContent = "On call";
    status.classList.add("live");
    message.disabled = false;
    sendButton.disabled = false;
    dispatchButton.disabled = false;
    hangupButton.disabled = false;
    if (c.notice) {
      notice.textContent = c.notice;
      notice.hidden = false;
    }
    log.replaceChildren(...c.transcript.map(turnItem));
    fillCad(form, c.cad);
    savedCad = JSON.stringify(readCad(form));
    if (c.dispatchedAtMs !== null) markDispatched(c.dispatchedAtMs);
    startClock();
    message.focus();
  };

  const markDispatched = (atMs: number) => {
    dispatchState.textContent = `Dispatched at ${clock(atMs)}`;
    dispatchState.classList.add("done");
    dispatchButton.disabled = true;
    dispatchButton.textContent = "Dispatched";
  };

  const setCadStatus = (text: string) => {
    if (cadStatus) cadStatus.textContent = text;
  };

  /** Notes that the server now has `cad`, unless the form changed again since. */
  const markSaved = (sent: string) => {
    savedCad = sent;
    if (JSON.stringify(readCad(form)) === sent) {
      window.clearTimeout(saveTimer);
      setCadStatus("Saved");
    }
  };

  const saveCadSoon = () => {
    if (!call) return;
    window.clearTimeout(saveTimer);
    if (JSON.stringify(readCad(form)) === savedCad) {
      setCadStatus("Saved");
      return;
    }
    setCadStatus("Unsaved changes");
    if (!autosaveOn) return;
    saveTimer = window.setTimeout(async () => {
      if (!call) return;
      const cad = readCad(form);
      const sent = JSON.stringify(cad);
      if (sent === savedCad) return setCadStatus("Saved");
      try {
        await api.saveCad(call.callId, cad);
        markSaved(sent);
      } catch (err) {
        setCadStatus("Not saved");
        if (err instanceof ApiRequestError && err.code === "cad_limit") autosaveOn = false;
        showError(err);
      }
    }, SAVE_DELAY_MS);
  };

  /** Sends unsaved CAD changes right away, for when the page is going away. */
  const flushCad = () => {
    window.clearTimeout(saveTimer);
    if (!call || call.status !== "active" || !autosaveOn) return;
    const cad = readCad(form);
    if (JSON.stringify(cad) === savedCad) return;
    api.saveCadOnExit(call.callId, cad);
    savedCad = JSON.stringify(cad);
  };
  window.addEventListener("pagehide", flushCad);

  answerButton.addEventListener("click", async () => {
    answerButton.disabled = true;
    errorLine.textContent = "";
    try {
      goLive((await api.startCall(scenarioId)).call);
    } catch (err) {
      answerButton.disabled = false;
      showError(err);
    }
  });

  composer.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!call) return;
    const text = message.value.trim();
    if (!text) return;
    errorLine.textContent = "";
    const pending = turnItem({ speaker: "trainee", text, at: elapsed() });
    log.append(pending);
    message.value = "";
    message.disabled = true;
    sendButton.disabled = true;
    typing.hidden = false;
    log.scrollTop = log.scrollHeight;
    const cad = readCad(form);
    try {
      const { heard, reply } = await api.say(call.callId, text, cad);
      markSaved(JSON.stringify(cad));
      // Use the server's timestamp so the transcript matches the scorecard.
      pending.replaceWith(turnItem(heard));
      log.append(turnItem(reply));
    } catch (err) {
      showError(err);
    } finally {
      typing.hidden = true;
      message.disabled = false;
      sendButton.disabled = false;
      message.focus();
      log.scrollTop = log.scrollHeight;
    }
  });

  message.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      composer.requestSubmit();
    }
  });

  form.addEventListener("input", saveCadSoon);
  form.addEventListener("change", saveCadSoon);
  form.addEventListener("submit", (event) => event.preventDefault());

  dispatchButton.addEventListener("click", async () => {
    if (!call) return;
    dispatchButton.disabled = true;
    const cad = readCad(form);
    try {
      const { dispatchedAtMs } = await api.dispatch(call.callId, cad);
      markSaved(JSON.stringify(cad));
      markDispatched(dispatchedAtMs);
    } catch (err) {
      dispatchButton.disabled = false;
      showError(err);
    }
  });

  hangupButton.addEventListener("click", async () => {
    if (!call) return;
    if (hangupArmed === undefined) {
      hangupButton.textContent = "Confirm hang up";
      hangupButton.classList.add("armed");
      hangupArmed = window.setTimeout(() => {
        hangupArmed = undefined;
        hangupButton.textContent = "Hang up";
        hangupButton.classList.remove("armed");
      }, HANGUP_CONFIRM_MS);
      return;
    }
    window.clearTimeout(hangupArmed);
    hangupButton.disabled = true;
    hangupButton.textContent = "Scoring...";
    window.clearTimeout(saveTimer);
    try {
      const { attemptId } = await api.hangUp(call.callId, readCad(form));
      call = { ...call, status: "ended" };
      navigate(`#/attempt/${attemptId}`);
    } catch (err) {
      hangupButton.disabled = false;
      hangupButton.textContent = "Hang up";
      showError(err);
    }
  });

  const onKey = (event: KeyboardEvent) => {
    if (!event.altKey) return;
    if (event.key === "1") {
      event.preventDefault();
      message.focus();
    } else if (event.key === "2") {
      event.preventDefault();
      form.querySelector<HTMLInputElement>("#cad-location")?.focus();
    }
  };
  window.addEventListener("keydown", onKey);

  if (call) goLive(call);

  return () => {
    flushCad();
    timers.forEach((t) => window.clearInterval(t));
    window.clearTimeout(hangupArmed);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("pagehide", flushCad);
  };
}
