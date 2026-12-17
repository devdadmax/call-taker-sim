// Starts an isolated local Worker for the Playwright suite: fresh D1 state,
// the scripted caller forced on, and ports reserved for end-to-end runs.
import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = process.env.E2E_PORT ?? "8823";
const INSPECTOR_PORT = process.env.E2E_INSPECTOR_PORT ?? "8824";
// Throwaway state lives in the temp dir: local D1 and Durable Object storage
// fsync on every write, which is slow on spinning disks.
const STATE = process.env.E2E_STATE_DIR ?? join(tmpdir(), "call-taker-sim-e2e");

function run(cmd: string, args: string[]): void {
  const result = spawnSync(cmd, args, { stdio: "inherit", env: { ...process.env, CI: "1" } });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

rmSync(STATE, { recursive: true, force: true });
run("pnpm", ["build"]);
run("pnpm", [
  "exec",
  "wrangler",
  "d1",
  "migrations",
  "apply",
  "DB",
  "--local",
  "--persist-to",
  STATE,
]);
run("pnpm", [
  "exec",
  "wrangler",
  "d1",
  "execute",
  "DB",
  "--local",
  "--persist-to",
  STATE,
  "--file",
  "build/scenarios.sql",
]);

const server = spawn(
  "pnpm",
  [
    "exec",
    "wrangler",
    "dev",
    "--port",
    PORT,
    "--inspector-port",
    INSPECTOR_PORT,
    "--persist-to",
    STATE,
    "--var",
    "ALLOW_MODEL_CALLS:false",
    "--var",
    "CALLER_PROVIDER:scripted",
    "--var",
    "REVIEW_PROVIDER:none",
    "--var",
    "VISITOR_DAILY_CALL_CAP:10000",
  ],
  { stdio: "inherit" },
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.kill(signal));
}
server.on("exit", (code) => process.exit(code ?? 0));
