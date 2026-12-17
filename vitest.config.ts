import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { loadScenarioFiles } from "./scripts/scenario-files";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  const scenarios = loadScenarioFiles().map((f) => ({ ...f.scenario, contentHash: f.contentHash }));

  return {
    test: {
      projects: [
        {
          test: {
            name: "unit",
            include: ["test/unit/**/*.test.ts"],
            environment: "node",
          },
        },
        {
          test: {
            name: "evals",
            include: ["evals/**/*.eval.ts"],
            environment: "node",
            testTimeout: 120_000,
          },
        },
        {
          plugins: [
            cloudflareTest({
              wrangler: { configPath: "./wrangler.jsonc" },
              miniflare: {
                bindings: {
                  TEST_MIGRATIONS: migrations,
                  TEST_SCENARIOS: scenarios,
                  ALLOW_MODEL_CALLS: "false",
                  CALLER_PROVIDER: "scripted",
                  REVIEW_PROVIDER: "none",
                },
              },
            }),
          ],
          test: {
            name: "worker",
            include: ["test/worker/**/*.test.ts"],
            setupFiles: ["./test/worker/setup.ts"],
          },
        },
      ],
    },
  };
});
