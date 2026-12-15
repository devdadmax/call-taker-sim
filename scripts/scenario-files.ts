import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { ScenarioSchema, type Scenario } from "../src/core/scenario";

export const SCENARIO_DIR = new URL("../scenarios/", import.meta.url).pathname;

export interface ScenarioFile {
  file: string;
  scenario: Scenario;
  contentHash: string;
}

export class ScenarioFileError extends Error {}

export function loadScenarioFiles(dir = SCENARIO_DIR): ScenarioFile[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();
  const errors: string[] = [];
  const loaded: ScenarioFile[] = [];

  for (const file of files) {
    const raw = parseYaml(readFileSync(join(dir, file), "utf8"));
    const result = ScenarioSchema.safeParse(raw);
    if (!result.success) {
      for (const issue of result.error.issues) {
        errors.push(`${file}: ${issue.path.join(".") || "(root)"}: ${issue.message}`);
      }
      continue;
    }
    const expectedFile = `${result.data.id}.yaml`;
    if (file !== expectedFile) {
      errors.push(`${file}: file name must match id (expected ${expectedFile})`);
      continue;
    }
    const json = JSON.stringify(result.data);
    loaded.push({
      file,
      scenario: result.data,
      contentHash: createHash("sha256").update(json).digest("hex").slice(0, 16),
    });
  }

  if (errors.length > 0) throw new ScenarioFileError(errors.join("\n"));
  if (loaded.length === 0) throw new ScenarioFileError(`no scenarios found in ${dir}`);
  return loaded;
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** SQL that upserts every scenario and deactivates any that were removed from the repo. */
export function scenariosToSql(files: ScenarioFile[]): string {
  const statements = files.map(({ scenario: s, contentHash }) => {
    const values = [
      sqlString(s.id),
      sqlString(s.title),
      sqlString(s.teaser),
      sqlString(s.severity),
      sqlString(s.difficulty),
      sqlString(JSON.stringify(s)),
      sqlString(contentHash),
    ].join(", ");
    return (
      `INSERT INTO scenarios (id, title, teaser, severity, difficulty, body, content_hash, active, updated_at) ` +
      `VALUES (${values}, 1, unixepoch()) ` +
      `ON CONFLICT(id) DO UPDATE SET title = excluded.title, teaser = excluded.teaser, ` +
      `severity = excluded.severity, difficulty = excluded.difficulty, body = excluded.body, ` +
      `content_hash = excluded.content_hash, active = 1, updated_at = excluded.updated_at;`
    );
  });
  const ids = files.map((f) => sqlString(f.scenario.id)).join(", ");
  statements.push(`UPDATE scenarios SET active = 0 WHERE id NOT IN (${ids});`);
  return statements.join("\n") + "\n";
}
