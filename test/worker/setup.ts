import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Seed the real scenario files (parsed in vitest.config.ts) so integration tests grade the same content users see.
await env.DB.batch(
  env.TEST_SCENARIOS.map(({ contentHash, ...s }) =>
    env.DB.prepare(
      `INSERT OR REPLACE INTO scenarios (id, title, teaser, severity, difficulty, body, content_hash, active, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, unixepoch())`,
    ).bind(s.id, s.title, s.teaser, s.severity, s.difficulty, JSON.stringify(s), contentHash),
  ),
);
