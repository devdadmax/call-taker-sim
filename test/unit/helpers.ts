import { emptyCad, type CadEntry } from "../../src/core/cad";
import type { Scenario } from "../../src/core/scenario";
import type { Turn } from "../../src/core/transcript";
import { loadScenarioFiles } from "../../scripts/scenario-files";

const scenarios = new Map(loadScenarioFiles().map((f) => [f.scenario.id, f.scenario]));

export function scenario(id: string): Scenario {
  const s = scenarios.get(id);
  if (!s) throw new Error(`no scenario ${id}`);
  // Hand out a copy so a test can't leak mutations into another.
  return structuredClone(s);
}

export function allScenarios(): Scenario[] {
  return [...scenarios.values()].map((s) => structuredClone(s));
}

export function cad(overrides: Partial<CadEntry> = {}): CadEntry {
  return { ...emptyCad(), ...overrides };
}

/** Builds a transcript from alternating trainee/caller lines, ten seconds apart. */
export function transcript(...lines: [speaker: Turn["speaker"], text: string][]): Turn[] {
  return lines.map(([speaker, text], i) => ({ speaker, text, at: (i + 1) * 10_000 }));
}
