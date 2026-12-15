import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classify } from "../../src/core/intents";
import { ScenarioSchema } from "../../src/core/scenario";
import { loadScenarioFiles, ScenarioFileError, scenariosToSql } from "../../scripts/scenario-files";
import { allScenarios } from "./helpers";

describe("scenario files", () => {
  const scenarios = allScenarios();

  it("ships between three and eight scenarios", () => {
    expect(scenarios.length).toBeGreaterThanOrEqual(3);
    expect(scenarios.length).toBeLessThanOrEqual(8);
  });

  it("covers a range of severities", () => {
    const severities = new Set(scenarios.map((s) => s.severity));
    expect(severities.size).toBeGreaterThanOrEqual(3);
  });

  it("has unique ids", () => {
    const ids = scenarios.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(allScenarios().map((s) => [s.id, s] as const))(
    "%s: teaser does not give away the location or callback",
    (_id, s) => {
      const teaser = s.teaser.toLowerCase();
      for (const token of s.facts.location.matchTokens.flatMap((t) => t.split("|"))) {
        if (token.length > 2) expect(teaser).not.toContain(token.toLowerCase());
      }
      expect(teaser).not.toContain(s.facts.callback.slice(-4));
    },
  );

  it.each(allScenarios().map((s) => [s.id, s] as const))(
    "%s: some location line contains the real location",
    (_id, s) => {
      const lines = [
        ...(s.script.lines.location ?? []),
        ...(s.script.lines.verifyLocation ?? []),
      ].join(" ");
      const digits = s.facts.location.matchTokens.filter((t) => /^\d+$/.test(t));
      for (const d of digits) expect(lines).toContain(d);
    },
  );

  it.each(allScenarios().map((s) => [s.id, s] as const))(
    "%s: instruction patterns are not triggered by the standard opening",
    (_id, s) => {
      const opening = "911, what is the address of your emergency?";
      for (const instr of s.rubric.instructions) {
        expect(instr.patterns.some((p) => new RegExp(p, "i").test(opening))).toBe(false);
      }
      expect(classify(opening)).toEqual(["location"]);
    },
  );
});

describe("scenario validation", () => {
  const base = allScenarios()[0]!;

  it("rejects an invalid regex in a rubric pattern", () => {
    const bad = structuredClone(base);
    bad.rubric.instructions = [{ id: "x", label: "X", weight: 5, patterns: ["(unclosed"] }];
    expect(ScenarioSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects callback lines that do not contain the callback number", () => {
    const bad = structuredClone(base);
    bad.script.lines.callback = ["It's 555-555-9999."];
    const result = ScenarioSchema.safeParse(bad);
    expect(result.success).toBe(false);
  });

  it("rejects unknown fields so typos are caught", () => {
    expect(ScenarioSchema.safeParse({ ...base, sevrity: "low" }).success).toBe(false);
  });

  it("requires the file name to match the id", () => {
    const dir = mkdtempSync(join(tmpdir(), "scenarios-"));
    writeFileSync(join(dir, "wrong-name.yaml"), JSON.stringify(base));
    expect(() => loadScenarioFiles(dir)).toThrow(ScenarioFileError);
  });
});

describe("scenariosToSql", () => {
  it("escapes quotes and deactivates removed scenarios", () => {
    const files = loadScenarioFiles();
    const sql = scenariosToSql(files);
    expect(sql).toContain("ON CONFLICT(id) DO UPDATE");
    expect(sql).toContain("UPDATE scenarios SET active = 0 WHERE id NOT IN (");
    // The cardiac scenario's caller name contains double quotes and an apostrophe appears in many lines.
    expect(sql).toContain("''");
    expect(sql.split("\n").filter((l) => l.startsWith("INSERT")).length).toBe(files.length);
  });
});
