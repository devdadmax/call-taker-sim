import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { UNIVERSAL_CHECKS } from "../../src/core/scoring";

describe("docs/scoring.md", () => {
  const doc = readFileSync(new URL("../../docs/scoring.md", import.meta.url), "utf8");
  const rows = doc
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );

  it.each(UNIVERSAL_CHECKS.map((c) => [c.label, c] as const))(
    "documents %s accurately",
    (_label, c) => {
      expect(rows).toContainEqual([
        c.label,
        String(c.weight),
        c.critical ? "yes" : "",
        c.description,
      ]);
    },
  );

  it("documents no checks that don't exist", () => {
    const labels = new Set(UNIVERSAL_CHECKS.map((c) => c.label));
    const documented = rows.slice(2).map((r) => r[0]);
    expect(documented.filter((l) => !labels.has(l ?? ""))).toEqual([]);
  });
});
