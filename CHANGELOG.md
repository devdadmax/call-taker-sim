# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

Preparing the first public deployment at https://calltaker.hardenwallace.dev.

### Added

- Production `wrangler.jsonc`: custom domain route, no `workers.dev` or preview URLs, static
  404 page, and scripted-only vars.
- `ALLOW_MODEL_CALLS` switch. Unless it is exactly `true`, the caller is scripted, rubric review
  is skipped and the API key is never read. The daily model budget now defaults to zero.
- Per-client rate limits on the API and on starting calls, a 16 KB request body cap, and a cap
  of 60 autosaves per call.
- Sharing polish: canonical URL, Open Graph and Twitter card metadata with a preview image,
  favicon, `robots.txt`, `sitemap.xml`, and a footer linking to the project page and source.
- Security headers on static assets (CSP, `frame-ancestors 'none'`, HSTS, `nosniff`, referrer
  policy) and on API responses.
- README "Deploying" section with one-time commands and a free plan budget estimate.

### Changed

- The CAD entry is sent with every message and dispatch; autosave waits for a 2.5 second pause
  and skips unchanged entries, and unsaved changes are flushed when the page is closed.
- A call's Durable Object storage is deleted 10 minutes after hang-up (was an hour) and 30
  minutes after an unfinished call started (was 75 minutes).
- The home page describes the caller that is actually configured, and the rubric and scorecard
  no longer mention model review when it is off.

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
