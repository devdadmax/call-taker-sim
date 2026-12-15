-- Scenarios are authored as YAML in /scenarios and loaded with `pnpm db:setup`.
CREATE TABLE scenarios (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  teaser TEXT NOT NULL,
  severity TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  body TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

-- One row per completed call. scenario_hash pins the exact scenario version graded.
CREATE TABLE attempts (
  id TEXT PRIMARY KEY,
  scenario_id TEXT NOT NULL,
  scenario_hash TEXT NOT NULL,
  caller_provider TEXT NOT NULL,
  caller_model TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  dispatch_ms INTEGER,
  score INTEGER NOT NULL,
  band TEXT NOT NULL,
  scorecard TEXT NOT NULL,
  transcript TEXT NOT NULL,
  cad TEXT NOT NULL,
  trainee_turns INTEGER NOT NULL,
  guarded_replies INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  caller_latency_ms_avg INTEGER
);

CREATE INDEX attempts_by_scenario ON attempts (scenario_id, ended_at);

-- Calls started per visitor per UTC day. visitor is a salted hash, never a raw IP.
CREATE TABLE visitor_usage (
  visitor TEXT NOT NULL,
  day TEXT NOT NULL,
  calls INTEGER NOT NULL,
  PRIMARY KEY (visitor, day)
);

-- Estimated model spend per UTC day, for the daily budget switch.
CREATE TABLE llm_spend (
  day TEXT PRIMARY KEY,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0
);
