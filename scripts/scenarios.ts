import { mkdirSync, writeFileSync } from "node:fs";
import { loadScenarioFiles, ScenarioFileError, scenariosToSql } from "./scenario-files";

const command = process.argv[2] ?? "check";

try {
  const files = loadScenarioFiles();
  if (command === "build") {
    mkdirSync("build", { recursive: true });
    writeFileSync("build/scenarios.sql", scenariosToSql(files));
    console.log(`Wrote build/scenarios.sql (${files.length} scenarios)`);
  } else if (command === "check") {
    for (const f of files) console.log(`ok  ${f.file}`);
  } else {
    console.error(`Unknown command "${command}". Use "check" or "build".`);
    process.exit(2);
  }
} catch (err) {
  if (err instanceof ScenarioFileError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
