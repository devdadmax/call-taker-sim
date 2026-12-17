# Call-Taker Sim

A 911 call-taking practice line in the browser. A simulated caller plays a scenario, you work
the call by typing while you fill in a CAD entry, send the call to dispatch when you have
enough, and hang up to get a scorecard.

**Live:** <https://calltaker.hardenwallace.dev> (scripted caller; no AI model is called) ·
[Project page](https://hardenwallace.dev/projects/call-taker-sim)

> **Practice only.** This is not certified dispatcher training. It does not use or imitate any
> proprietary dispatch protocol (no IAED, APCO or agency card sets). The checklists are generic
> and written from scratch, and every scenario is fictional.

## Why

Free practice for dispatcher applicants is mostly written tests. The hard part of the job is
talking and typing at the same time while the person on the line is panicking, evasive or wrong
about where they are. Written tests can't simulate that. This can, at least in text.

## What v0.1 does

- **Five scenarios** of varied severity and caller behavior: a loud party (low), a rear-end
  crash where the caller names the wrong road (medium), a kitchen fire with a panicking caller
  (high), a domestic disturbance reported by a reluctant neighbor (high), and a cardiac arrest
  that needs CPR instructions (critical).
- **A caller behind an interface.** The default is a deterministic scripted caller driven by the
  scenario file. A Claude-backed caller exists in the code and can be switched on locally with
  environment variables; the public deployment does not use it. Both go through the same output
  guard.
- **A CAD entry form** with location, incident type, priority, callback number, patient count,
  hazard flags and narrative. The entry is sent with every message, dispatch and hang-up, and
  autosaved after a pause in typing, so the call survives a page reload.
- **A scorecard** built from deterministic checks over the CAD entry and the transcript, with
  evidence quoted from what you typed, a debrief of what was really going on, and soft-skill
  review items.
- **Abuse and cost limits:** per-client rate limits on the API and on starting calls, a
  per-visitor daily call cap, per-call message, autosave and time limits, a request size cap, and
  (for the model caller) an explicit opt-in switch and a daily spend budget that switches new
  calls to the scripted caller once it is used up.

## Architecture

```
browser (vanilla TS, static assets)
   │  JSON over fetch (only /api/* runs the Worker)
   ▼
Worker (src/worker/index.ts) ── rate limits, routes, validation, visitor cap, caller choice
   │                         └─ D1: scenarios, attempts, visitor_usage, llm_spend
   ▼
CallSession Durable Object (one per call)
   ├─ hidden scenario, transcript, CAD entry, dispatch time
   ├─ CallerProvider ── ScriptedCaller (default) | AnthropicCaller
   ├─ guardCallerReply (in-character / no-coaching filter)
   └─ on hang-up: scoreCall (deterministic) + RubricReviewer (optional) → D1 attempts
```

- **One Durable Object per call.** It holds the scenario facts so the browser only ever sees what
  the caller says. Requests to one call are serialized, which makes turn order and dispatch
  timing exact without locking. An alarm deletes all of a call's storage 10 minutes after
  hang-up (the scored attempt is in D1 by then), or 30 minutes after an unfinished call started.
  Nothing is rescheduled after that, so finished calls hold no storage and no alarms.
- **Scenarios are YAML in `scenarios/`**, validated by a Zod schema (`src/core/scenario.ts`) and
  loaded into D1 by `pnpm db:setup`. Trainers can review and edit them without touching code.
  Each attempt records the scenario's content hash, so scores can be traced to the exact version
  graded.
- **`src/core/` has no Cloudflare dependencies.** Scoring, intent classification, callers, the
  guard and the reviewer run the same in the Worker, in Node tests and in the eval suite.

### The caller

`CallerProvider` (`src/core/caller/types.ts`) has one method, `reply({ scenario, transcript,
state })`. Two implementations:

- `ScriptedCaller`: classifies the trainee's message with a keyword intent classifier and answers
  from the scenario's script. It is deterministic. Scripts can encode behavior: list a refusal
  before the answer and the caller gives in on the second ask; give a wrong location first and a
  correction under `verifyLocation`, and the caller corrects themselves only when challenged.
- `AnthropicCaller`: calls the Claude Messages API with a system prompt built from the scenario
  (`src/core/caller/prompt.ts`). The prompt is a pure function of the scenario so it is identical
  on every turn and cached. It asks for low effort because a caller should answer quickly. It
  opts in to server-side refusal fallback by default.

Every reply, from either provider, goes through `guardCallerReply` before the trainee sees it.
The guard strips stage directions and replaces anything that breaks character (AI disclosure,
coaching, mentions of protocols or simulations) or a refusal with one of the scenario's own
fallback lines, and records why on the transcript.

### Scoring

The score is entirely deterministic. See [docs/scoring.md](docs/scoring.md) for every check.

- Universal checks: location asked first, location verified, correct location in CAD, callback
  number, incident type, priority, injuries asked, patient count, scene safety asked, hazards
  flagged, dispatched, time to dispatch, and whether CAD had the essentials at the moment of
  dispatch.
- Scenario checks: instructions defined in the YAML as regular expressions, for example "told
  the caller to stay out of the house".
- Missing a critical check (location, incident type, never dispatching) caps the result at
  "Needs work" whatever the points.

**Why deterministic first.** A trainee has to trust the score, and a trainer has to be able to
argue with it. Rules over the CAD entry and the transcript give the same answer for the same
call, explain themselves with the line they matched, and can be unit-tested one by one. A model
grader would be cheaper to write and harder to trust: scores would drift between runs and
model versions, and a wrong mark would be hard to dispute.

**Where a model is used.** Some things are judgment calls that keyword rules can't see: did the
call-taker take control of a panicking caller, stay courteous with an irritated one, recognize
that gasping is not normal breathing? Those are listed per scenario as review items. With
`ALLOW_MODEL_CALLS=true` and `REVIEW_PROVIDER=anthropic` they get an advisory rating from Claude using structured output, with
any quoted evidence checked against the transcript verbatim. They are shown beside the score and
never change it. With review off (the default, and always on the public site) they are shown as
self-review prompts.

## Running locally

Requirements: Node 22 and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
pnpm db:setup      # apply D1 migrations and load scenarios into local D1
pnpm dev           # builds the client and starts wrangler on http://localhost:8821
```

Everything runs locally on the scripted caller. No account, login or API key is needed.

Local D1 and Durable Object storage live in `.wrangler/`. They write synchronously, so on a
spinning disk the first requests can be slow; the e2e server keeps its state in the system temp
directory for that reason.

### Using the Claude caller

The public deployment never calls a model. To try the model caller locally, copy
`.dev.vars.example` to `.dev.vars` and set:

```sh
ALLOW_MODEL_CALLS=true         # required; without it every model path stays off
CALLER_PROVIDER=anthropic
ANTHROPIC_API_KEY=...          # your key; never commit it
DAILY_LLM_BUDGET_USD=5         # estimated USD per day; 0 (the default) means no model calls
# optional
REVIEW_PROVIDER=anthropic
ANTHROPIC_MODEL=claude-sonnet-5-5
```

This makes billed API calls. Unless `ALLOW_MODEL_CALLS` is exactly `true`, the Worker ignores
`CALLER_PROVIDER`, `REVIEW_PROVIDER` and `ANTHROPIC_API_KEY`: the caller is scripted, review is
skipped and the key is never read, even if the key is stored as a secret
(`src/worker/config.ts`, tested in `test/worker/config.test.ts` and
`test/worker/hardening.test.ts`). The model id, review model, token prices used for the budget
estimate, budget and visitor cap are all variables in `wrangler.jsonc`. Set
`ANTHROPIC_REFUSAL_FALLBACK=off` for a model that does not support server-side fallback. The
provider is swappable: implement `CallerProvider` (and optionally `RubricReviewer`) and select it
in `src/worker/call-session.ts`.

## Testing

| Command                | What it runs                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`            | ESLint (typescript-eslint strict) and Prettier check                                                                  |
| `pnpm typecheck`       | `tsc` for the Worker, the browser client and Node scripts/tests                                                       |
| `pnpm test`            | Unit tests (Node) and Workers integration tests (`@cloudflare/vitest-plugin`, real D1 and Durable Objects in workerd) |
| `pnpm eval`            | Caller evals: in character, no coaching, no invented numbers, facts given when asked. Scripted caller by default      |
| `pnpm test:e2e`        | Playwright against a local `wrangler dev` on port 8823 with fresh state and the scripted caller                       |
| `pnpm scenarios:check` | Validates every scenario file                                                                                         |

The Claude provider and reviewer are tested with an injected `fetch`, so no test touches the
network. To run the evals against the real model, which is billed:

```sh
EVAL_PROVIDER=anthropic ANTHROPIC_API_KEY=... pnpm eval
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, a check that generated Worker types are
current, scenario validation, unit and integration tests, evals on the scripted caller, and the
Playwright suite. A unit test (`test/unit/deploy-config.test.ts`) fails if `wrangler.jsonc` stops
pinning the scripted caller, review off and a zero model budget.

## Deploying

The public instance runs on Cloudflare's Workers Free plan at `calltaker.hardenwallace.dev`, a
Workers custom domain on a zone in the same Cloudflare account. `wrangler.jsonc` is the
production config: scripted caller only, no `workers.dev` or preview URLs.

One-time setup:

```sh
pnpm install
pnpm exec wrangler login
pnpm exec wrangler d1 create call-taker-sim
# Paste the printed database_id into wrangler.jsonc, replacing the all-zero PLACEHOLDER id.
pnpm exec wrangler d1 migrations apply DB --remote
pnpm build:scenarios
pnpm exec wrangler d1 execute DB --remote --file build/scenarios.sql
pnpm build                       # builds public/app.js, which is not committed
pnpm exec wrangler deploy        # first deploy creates the Worker and the custom domain
# Salt for the per-visitor hash: paste any long random value (e.g. from `openssl rand -hex 32`).
pnpm exec wrangler secret put VISITOR_HASH_SALT
```

Later deploys are `pnpm build && pnpm exec wrangler deploy`. `pnpm exec wrangler deploy --dry-run`
checks the config and bundle without uploading anything.

`wrangler deploy` creates the `calltaker.hardenwallace.dev` custom domain and its DNS record; an
existing DNS record for that name has to be removed first. After a scenario change, rerun
`pnpm build:scenarios` and the `d1 execute` command. Never set `ANTHROPIC_API_KEY` or
`ALLOW_MODEL_CALLS` on this Worker.

Remote resources this creates: one Worker (`call-taker-sim`) with its custom domain, one D1
database (`call-taker-sim`), the `CallSession` Durable Object namespace, two rate limit
namespaces (ids `4301` and `4302`, which must not be used by another Worker on the account) and
one secret.

### Free plan budget

The Workers Free plan allows 100,000 Worker requests a day for the whole account, and this
project shares it with other Workers. Cloudflare's pricing pages (December 2026) also list, per
day on the Free plan, 100,000 Durable Object requests (alarms included), and 5 million rows read
and 100,000 rows written for each of D1 and Durable Object storage, with 5 GB of storage each.
Check the current pages before relying on these figures.

- **The UI is free to serve.** Only `/api/*` runs the Worker (`run_worker_first`). HTML, script,
  styles, images, `robots.txt` and the 404 page are static assets, which don't count as Worker
  requests. There is no polling.
- **Requests per call (estimate).** One request each to list calls, start, dispatch, hang up and
  load the scorecard, plus one per message. The CAD entry travels with each message, so a
  separate autosave is sent only when the entry changed and the trainee then stops typing for
  2.5 seconds without sending a message. A typical call of about 15 messages and a few
  autosaves comes to roughly **20 to 25 Worker requests** and a similar number of Durable
  Object requests (each call to the call's object, plus one alarm). A call is capped at 40 messages and 60 autosaves, about **110 requests**
  at most.
- **Storage rows per call (estimate).** D1, from the row counts local D1 reports for each query:
  about 14 rows read and 5 rows written per call (listing calls, the visitor cap and storing the
  attempt, which is about 5 KB for a short call). Durable Object storage: one row written per
  message, autosave and dispatch, plus a few for start, the two alarms and the final delete,
  so roughly 25 for a typical call. Finished calls keep no Durable Object storage.
- **What that allows (estimate).** If this project gets a quarter of the account's Worker
  requests (25,000 a day), that is about 1,000 typical calls a day. Worker requests run out
  well before D1 or Durable Object rows do.
- **Per-client bounds.** 120 API requests a minute and 6 call starts a minute per client, and 20
  calls per visitor per UTC day. The rate limits are counted per Cloudflare location and are
  approximate. They stop one client from looping on the API; they do not stop a distributed
  flood, which would need a WAF rule in front of the Worker.
- **When the account allowance runs out,** requests that need the Worker fail with a Cloudflare
  error until the allowance resets at 00:00 UTC. Static pages are not counted, so the page still
  loads, and any API error without this app's own error body is shown as "the practice line is
  at capacity".

## Writing scenarios

See [scenarios/README.md](scenarios/README.md). In short: one YAML file per call, named after its
`id`, with the caller persona, the hidden situation and facts, script lines per question type,
and the rubric. `pnpm scenarios:check` validates it, and the test suite checks that teasers don't
give the call away and that the scripted caller can actually reveal the location and callback.

## Design decisions and limitations

- **Text mode only.** Voice is the obvious next step and the most expensive one.
- **The intent classifier is keyword-based.** It is predictable and testable, and it will miss
  unusual phrasings ("what's your twenty" is not recognized). Missed phrasings affect both the
  scripted caller's replies and the transcript-based checks. The fix is more patterns plus tests,
  not a model call in the scoring path.
- **Instruction checks are regular expressions** over what the trainee typed. They check that an
  instruction was given, not that it was given well; that is what the review items are for.
- **Time to dispatch targets allow for typing.** They are set per scenario and are not
  real-world standards.
- **The scripted caller is shallow.** It answers at most two questions per message and does not
  track emotional state. The model caller is the realistic one; the scripted one exists so the
  app, tests and CI work for free and deterministically.
- **The public deployment is scripted only.** The Claude caller and the model rubric review
  exist in the code and are tested, but they are switched off on the live site, which makes no
  model calls. The review items on a scorecard are therefore self-review prompts there.
- **Attempts are kept indefinitely** in D1. There is no retention job yet.
- **Spend is an estimate.** It is computed from token usage and the configured prices, not read
  from a bill. It gates new model calls; it does not stop a call already in progress, which is
  bounded by the per-call message and time limits instead.
- **No accounts.** Attempts are stored by id only. The visitor cap and rate limits use a salted
  per-day hash of the client IP; raw IPs are not stored.

## Roadmap

- Turn the model caller on for the public site once a spend budget is agreed: Turnstile on call
  start, and an AI Gateway in front of the model calls for logging and rate limits.
- A retention job that deletes old attempts from D1.
- Measured cost and latency per call from real model runs, published with the method used. The
  attempts table already records tokens, estimated cost and average caller latency per call.
- More scenarios (non-English speaker, third-party caller, child caller) and a contributor guide
  for trainers.
- Mid-call interruptions: the caller adding information or the line going quiet on a timer, via
  Durable Object alarms.
- Voice mode.
- Optionally sending completed calls to a dispatch board as incidents.

## License

Code: MIT (see [LICENSE](LICENSE)). Scenario files in `scenarios/` are marked CC BY 4.0 in their
`license` field so trainers can reuse and adapt them.
