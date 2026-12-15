import { hazardLabel, incidentLabel, normalizePhone, type CadEntry, type HazardCode } from "./cad";
import { classify, containsAllTokens, SAFETY_INTENTS, type Intent } from "./intents";
import type { ReviewResult } from "./review/types";
import type { Scenario } from "./scenario";
import type { Turn } from "./transcript";

export type CheckCategory = "location" | "information" | "safety" | "dispatch" | "instructions";

export interface CheckDefinition {
  id: string;
  label: string;
  category: CheckCategory;
  weight: number;
  /** Missing a critical check caps the result at "Needs work" whatever the points. */
  critical: boolean;
  description: string;
}

export interface CheckResult {
  id: string;
  label: string;
  category: CheckCategory;
  weight: number;
  critical: boolean;
  status: "pass" | "fail" | "skipped";
  detail: string;
  evidence?: string;
}

export type Band = "strong" | "gaps" | "needs-work";

export const BAND_LABELS: Record<Band, string> = {
  strong: "Strong call",
  gaps: "Solid, with gaps",
  "needs-work": "Needs work",
};

export interface CallRecord {
  scenario: Scenario;
  transcript: readonly Turn[];
  /** CAD entry at hang-up. */
  cad: CadEntry;
  /** Milliseconds after answer when the call was sent to dispatch, and the CAD entry at that moment. */
  dispatch: { at: number; cad: CadEntry } | null;
  /** Milliseconds after answer when the call ended. */
  endedAt: number;
}

export interface Debrief {
  title: string;
  severity: Scenario["severity"];
  situation: string;
  location: string;
  callback: string;
  incidentTypes: string[];
  priority: number;
  patients: number | null;
  hazards: string[];
}

export interface Scorecard {
  version: 1;
  scenarioId: string;
  scenarioTitle: string;
  score: number;
  earned: number;
  possible: number;
  band: Band;
  bandLabel: string;
  criticalMisses: string[];
  checks: CheckResult[];
  timing: { callSeconds: number; dispatchSeconds: number | null; targetSeconds: number };
  debrief: Debrief;
  review: ReviewResult;
}

/**
 * Checks applied to every scenario. Published through /api/rubric and
 * docs/scoring.md so trainees can see exactly how they are graded.
 */
export const UNIVERSAL_CHECKS: readonly CheckDefinition[] = [
  {
    id: "location-first",
    label: "Asked for the location first",
    category: "location",
    weight: 10,
    critical: false,
    description:
      "Your first question asked where the emergency is. If the call drops after that, responders can still be sent.",
  },
  {
    id: "location-verified",
    label: "Verified the location",
    category: "location",
    weight: 10,
    critical: false,
    description:
      "You read the location back to the caller or confirmed it with a cross street, landmark, unit number or mile marker.",
  },
  {
    id: "address-correct",
    label: "Correct location in CAD",
    category: "location",
    weight: 15,
    critical: true,
    description: "The CAD location field matches where the emergency actually is.",
  },
  {
    id: "callback-captured",
    label: "Callback number in CAD",
    category: "information",
    weight: 10,
    critical: false,
    description: "The CAD callback field holds the caller's number (7 or 10 digits).",
  },
  {
    id: "chief-complaint",
    label: "Correct incident type",
    category: "information",
    weight: 10,
    critical: true,
    description: "The CAD incident type matches the nature of the emergency.",
  },
  {
    id: "priority",
    label: "Appropriate priority",
    category: "information",
    weight: 5,
    critical: false,
    description: "The CAD priority matches the scenario (1 emergency, 2 urgent, 3 routine).",
  },
  {
    id: "injuries-asked",
    label: "Asked about injuries",
    category: "information",
    weight: 5,
    critical: false,
    description: "You asked whether anyone is hurt, breathing or awake.",
  },
  {
    id: "patients-recorded",
    label: "Patient count in CAD",
    category: "information",
    weight: 5,
    critical: false,
    description:
      "The CAD patient count matches the number of people hurt. Skipped when the caller cannot know.",
  },
  {
    id: "scene-safety",
    label: "Asked about scene safety",
    category: "safety",
    weight: 10,
    critical: false,
    description: "You asked about weapons or hazards before responders arrive.",
  },
  {
    id: "hazards-recorded",
    label: "Hazards recorded in CAD",
    category: "safety",
    weight: 5,
    critical: false,
    description:
      "Every hazard present on scene is flagged in CAD. Skipped when the scenario has none.",
  },
  {
    id: "dispatched",
    label: "Sent the call to dispatch",
    category: "dispatch",
    weight: 5,
    critical: true,
    description: "You pressed Send to dispatch before hanging up.",
  },
  {
    id: "time-to-dispatch",
    label: "Dispatched within the target time",
    category: "dispatch",
    weight: 10,
    critical: false,
    description:
      "Time from answering to dispatch was within the scenario's target. Targets allow for typing; they are not real-world standards.",
  },
  {
    id: "dispatched-with-essentials",
    label: "Dispatched with location and incident type",
    category: "dispatch",
    weight: 5,
    critical: false,
    description:
      "When you sent the call, CAD already had the correct location and incident type, so units were not sent blind.",
  },
];

function definition(id: string): CheckDefinition {
  const def = UNIVERSAL_CHECKS.find((c) => c.id === id);
  if (!def) throw new Error(`unknown check ${id}`);
  return def;
}

function result(
  id: string,
  status: CheckResult["status"],
  detail: string,
  evidence?: string,
): CheckResult {
  const { label, category, weight, critical } = definition(id);
  return {
    id,
    label,
    category,
    weight,
    critical,
    status,
    detail,
    ...(evidence ? { evidence } : {}),
  };
}

function seconds(ms: number): number {
  return Math.round(ms / 1000);
}

function traineeTurns(transcript: readonly Turn[]): Turn[] {
  return transcript.filter((t) => t.speaker === "trainee");
}

function firstTurnWith(turns: readonly Turn[], wanted: readonly Intent[]): Turn | undefined {
  return turns.find((t) => classify(t.text).some((i) => wanted.includes(i)));
}

function locationMatches(cad: CadEntry, scenario: Scenario): boolean {
  return containsAllTokens(cad.location, scenario.facts.location.matchTokens);
}

function phoneMatches(entered: string, actual: string): boolean {
  const a = normalizePhone(entered);
  const b = normalizePhone(actual);
  return a.length > 0 && (a === b || (a.length === 7 && b.endsWith(a)));
}

const INTENT_WORDS: Partial<Record<Intent, string>> = {
  location: "location",
  verifyLocation: "location",
  nature: "what is happening",
  callback: "callback number",
  injuries: "injuries",
  breathing: "breathing",
  conscious: "whether someone is awake",
  weapons: "weapons",
  hazards: "hazards",
  people: "how many people",
  callerName: "the caller's name",
  description: "a description",
  age: "age",
};

export function scoreCall(record: CallRecord): Omit<Scorecard, "review"> {
  const { scenario, transcript, cad, dispatch, endedAt } = record;
  const facts = scenario.facts;
  const trainee = traineeTurns(transcript);
  const checks: CheckResult[] = [];

  // Location first
  const firstQuestion = trainee.find((t) =>
    classify(t.text).some((i) => i !== "greeting" && i !== "reassurance"),
  );
  if (!firstQuestion) {
    checks.push(
      result("location-first", "fail", "No recognizable question was asked during the call."),
    );
  } else {
    const intents = classify(firstQuestion.text);
    if (intents.includes("location")) {
      checks.push(
        result(
          "location-first",
          "pass",
          "Your first question asked for the location.",
          firstQuestion.text,
        ),
      );
    } else {
      const asked = [...new Set(intents.map((i) => INTENT_WORDS[i]).filter(Boolean))].join(", ");
      checks.push(
        result(
          "location-first",
          "fail",
          `Your first question was about ${asked || "something else"}. Ask where the emergency is before anything else.`,
          firstQuestion.text,
        ),
      );
    }
  }

  // Location verified
  const verifyTurn = trainee.find(
    (t) =>
      classify(t.text).includes("verifyLocation") ||
      containsAllTokens(t.text, facts.location.matchTokens),
  );
  checks.push(
    verifyTurn
      ? result(
          "location-verified",
          "pass",
          "You confirmed the location with the caller.",
          verifyTurn.text,
        )
      : result(
          "location-verified",
          "fail",
          "You never read the location back or asked for a cross street, landmark or mile marker.",
        ),
  );

  // CAD location
  checks.push(
    locationMatches(cad, scenario)
      ? result("address-correct", "pass", `CAD location: "${cad.location}".`)
      : result(
          "address-correct",
          "fail",
          cad.location.trim()
            ? `CAD location "${cad.location}" does not match the incident location (${facts.location.address}).`
            : `CAD location was left empty. The incident was at ${facts.location.address}.`,
        ),
  );

  // Callback
  checks.push(
    phoneMatches(cad.callbackNumber, facts.callback)
      ? result("callback-captured", "pass", `CAD callback: ${cad.callbackNumber}.`)
      : result(
          "callback-captured",
          "fail",
          cad.callbackNumber.trim()
            ? `CAD callback "${cad.callbackNumber}" does not match the caller's number (${facts.callback}).`
            : `No callback number in CAD. The caller's number was ${facts.callback}.`,
        ),
  );

  // Incident type
  const expectedTypes = facts.incidentTypes.map(incidentLabel).join(" or ");
  checks.push(
    cad.incidentType && facts.incidentTypes.includes(cad.incidentType)
      ? result("chief-complaint", "pass", `Incident type: ${incidentLabel(cad.incidentType)}.`)
      : result(
          "chief-complaint",
          "fail",
          cad.incidentType
            ? `You entered ${incidentLabel(cad.incidentType)}; this call was ${expectedTypes}.`
            : `No incident type in CAD; this call was ${expectedTypes}.`,
        ),
  );

  // Priority
  checks.push(
    cad.priority === facts.priority
      ? result("priority", "pass", `Priority ${cad.priority}.`)
      : result(
          "priority",
          "fail",
          cad.priority === null
            ? `No priority set; expected ${facts.priority}.`
            : `Priority ${cad.priority} entered; expected ${facts.priority}.`,
        ),
  );

  // Injuries asked
  const injuryTurn = firstTurnWith(trainee, ["injuries", "breathing", "conscious"]);
  checks.push(
    injuryTurn
      ? result(
          "injuries-asked",
          "pass",
          "You asked about the patient's condition.",
          injuryTurn.text,
        )
      : result(
          "injuries-asked",
          "fail",
          "You never asked whether anyone was hurt, breathing or awake.",
        ),
  );

  // Patient count
  if (facts.patients === null) {
    checks.push(
      result(
        "patients-recorded",
        "skipped",
        "The caller could not know how many people were hurt.",
      ),
    );
  } else {
    checks.push(
      cad.patientCount === facts.patients
        ? result("patients-recorded", "pass", `Patients: ${cad.patientCount}.`)
        : result(
            "patients-recorded",
            "fail",
            cad.patientCount === null
              ? `No patient count in CAD; there ${facts.patients === 1 ? "was 1 patient" : `were ${facts.patients} patients`}.`
              : `CAD shows ${cad.patientCount}; there ${facts.patients === 1 ? "was 1 patient" : `were ${facts.patients} patients`}.`,
          ),
    );
  }

  // Scene safety
  const safetyTurn = firstTurnWith(trainee, SAFETY_INTENTS);
  checks.push(
    safetyTurn
      ? result("scene-safety", "pass", "You asked about dangers on scene.", safetyTurn.text)
      : result("scene-safety", "fail", "You never asked about weapons or hazards on scene."),
  );

  // Hazards recorded
  if (facts.hazards.length === 0) {
    checks.push(result("hazards-recorded", "skipped", "No hazards in this scenario."));
  } else {
    const missing = facts.hazards.filter((h: HazardCode) => !cad.hazards.includes(h));
    checks.push(
      missing.length === 0
        ? result(
            "hazards-recorded",
            "pass",
            `Flagged: ${facts.hazards.map(hazardLabel).join(", ")}.`,
          )
        : result(
            "hazards-recorded",
            "fail",
            `Not flagged in CAD: ${missing.map(hazardLabel).join(", ")}.`,
          ),
    );
  }

  // Dispatch
  const target = scenario.rubric.dispatchWithinSeconds;
  if (!dispatch) {
    checks.push(
      result("dispatched", "fail", "The call was never sent to dispatch. No units were sent."),
    );
    checks.push(result("time-to-dispatch", "fail", "Not dispatched."));
    checks.push(result("dispatched-with-essentials", "fail", "Not dispatched."));
  } else {
    const secs = seconds(dispatch.at);
    checks.push(result("dispatched", "pass", `Sent to dispatch at ${secs}s.`));
    checks.push(
      secs <= target
        ? result("time-to-dispatch", "pass", `${secs}s (target ${target}s).`)
        : result("time-to-dispatch", "fail", `${secs}s; the target for this call is ${target}s.`),
    );
    const hadLocation = locationMatches(dispatch.cad, scenario);
    const hadType =
      dispatch.cad.incidentType !== "" && facts.incidentTypes.includes(dispatch.cad.incidentType);
    const missing = [
      !hadLocation && "a correct location",
      !hadType && "a correct incident type",
    ].filter(Boolean);
    checks.push(
      missing.length === 0
        ? result(
            "dispatched-with-essentials",
            "pass",
            "Location and incident type were in CAD when you dispatched.",
          )
        : result(
            "dispatched-with-essentials",
            "fail",
            `When you dispatched, CAD did not have ${missing.join(" or ")}.`,
          ),
    );
  }

  // Scenario-specific instructions
  for (const instr of scenario.rubric.instructions) {
    const patterns = instr.patterns.map((p) => new RegExp(p, "i"));
    const turn = trainee.find((t) => patterns.some((re) => re.test(t.text)));
    checks.push({
      id: `instruction:${instr.id}`,
      label: instr.label,
      category: "instructions",
      weight: instr.weight,
      critical: false,
      status: turn ? "pass" : "fail",
      detail: turn ? "Done." : "Not found in the transcript.",
      ...(turn ? { evidence: turn.text } : {}),
    });
  }

  const counted = checks.filter((c) => c.status !== "skipped");
  const possible = counted.reduce((sum, c) => sum + c.weight, 0);
  const earned = counted.filter((c) => c.status === "pass").reduce((sum, c) => sum + c.weight, 0);
  const score = possible === 0 ? 0 : Math.round((earned / possible) * 100);
  const criticalMisses = checks
    .filter((c) => c.critical && c.status === "fail")
    .map((c) => c.label);
  const band: Band =
    criticalMisses.length > 0
      ? "needs-work"
      : score >= 85
        ? "strong"
        : score >= 65
          ? "gaps"
          : "needs-work";

  return {
    version: 1,
    scenarioId: scenario.id,
    scenarioTitle: scenario.title,
    score,
    earned,
    possible,
    band,
    bandLabel: BAND_LABELS[band],
    criticalMisses,
    checks,
    timing: {
      callSeconds: seconds(endedAt),
      dispatchSeconds: dispatch ? seconds(dispatch.at) : null,
      targetSeconds: target,
    },
    debrief: {
      title: scenario.title,
      severity: scenario.severity,
      situation: scenario.situation,
      location:
        [facts.location.address, facts.location.city].join(", ") +
        (facts.location.notes ? ` (${facts.location.notes})` : ""),
      callback: facts.callback,
      incidentTypes: facts.incidentTypes.map(incidentLabel),
      priority: facts.priority,
      patients: facts.patients,
      hazards: facts.hazards.map(hazardLabel),
    },
  };
}
