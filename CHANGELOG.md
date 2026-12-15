# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-14

First working version: text mode, scripted caller by default.

### Added

- Browser practice line: incoming call, chat-style phone line, CAD entry form with autosave,
  send to dispatch, hang up, and reload-safe calls.
- `CallSession` Durable Object per call holding the hidden scenario, transcript, CAD entry and
  dispatch time; JSON API on a Cloudflare Worker.
- D1 schema for scenarios, scored attempts, per-visitor daily caps and estimated daily model
  spend.
- Five YAML scenarios (low to critical severity) with a validated schema and a loader that
  builds D1 seed SQL.
- `CallerProvider` interface with a deterministic scripted caller and a Claude-backed caller,
  and an output guard that keeps replies in character.
- Deterministic scorecard: 13 universal checks plus scenario instruction checks, critical
  checks, evidence quotes and a debrief. Published at `/#/rubric` and in `docs/scoring.md`.
- Optional advisory rubric review by Claude using structured output, with verbatim-quote checks.
- Daily spend budget that falls back to the scripted caller, per-visitor call cap, and per-call
  message and time limits.
- Unit, Workers integration, caller eval and Playwright end-to-end suites, and a GitHub Actions
  workflow that runs them with lint and typecheck.
