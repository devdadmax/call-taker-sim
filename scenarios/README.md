# Scenarios

Each file here is one practice call. Scenario files are licensed CC BY 4.0 (see each file's
`license` field), so trainers can reuse and adapt them with attribution. All people, places and
phone numbers are fictional; phone numbers use the 555 range reserved for fiction.

## Ground rules

- Synthetic only. Do not base a scenario on a real call or a real person.
- No proprietary protocols. Instructions and checks must be generic and written from scratch,
  not taken from IAED, APCO or any agency's cards.
- The `teaser` is shown before the call. It may describe the caller, never the emergency, the
  location or the number.

## File layout

The file name must match `id` (`kitchen-fire.yaml` has `id: kitchen-fire`).

| Field                                                         | Purpose                                                                                                                                                                                                                                  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`, `severity`, `difficulty`, `teaser`, `callerBehavior` | Listing and debrief. Only `teaser`, `difficulty` and `callerBehavior` are shown before the call.                                                                                                                                         |
| `caller`                                                      | Name, persona and speech style for the model caller, plus `notes` for specific direction (for example, when to correct a wrong location).                                                                                                |
| `situation`                                                   | The full truth of the incident. Hidden until the debrief.                                                                                                                                                                                |
| `facts`                                                       | What the scorecard checks: `location.matchTokens`, `callback`, `incidentTypes`, `priority`, `patients` (`null` if the caller can't know), `hazards`.                                                                                     |
| `script.lines`                                                | Scripted-caller answers keyed by question type: `location`, `verifyLocation`, `nature`, `callback`, `injuries`, `breathing`, `conscious`, `weapons`, `hazards`, `people`, `callerName`, `description`, `age`, `reassurance`, `greeting`. |
| `script.reactions`                                            | Replies to scenario-specific instructions, matched by regular expression before the question types.                                                                                                                                      |
| `script.fallback`                                             | In-character lines for anything else. Also used by the guard when a model reply has to be replaced.                                                                                                                                      |
| `rubric.dispatchWithinSeconds`                                | Target time to dispatch, allowing for typing.                                                                                                                                                                                            |
| `rubric.instructions`                                         | Scored checks: a label, points (1 to 20) and regular expressions matched against what the trainee typed.                                                                                                                                 |
| `rubric.review`                                               | Unscored review items with guidance for the reviewer.                                                                                                                                                                                    |

## Script behavior

- Each list of lines is used in order and then stays on the last line. Put a refusal first to
  make a caller give in on the second ask.
- After the trainee verifies the location (asks for a cross street, landmark or mile marker,
  asks the caller to confirm, or reads back the real address), later location questions get the
  `verifyLocation` lines. That is how the wrong-road caller corrects himself only when
  challenged.
- At most two answers are combined into one reply.

## Checking a scenario

```sh
pnpm scenarios:check   # schema validation
pnpm test:unit         # includes teaser, location and pattern sanity checks
pnpm eval              # in-character, no-coaching and fact-consistency checks
```
