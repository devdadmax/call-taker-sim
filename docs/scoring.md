# How calls are scored

Every call is scored by fixed rules in [`src/core/scoring.ts`](../src/core/scoring.ts) over two
inputs: the CAD entry (at hang-up, and as it was at the moment of dispatch) and the transcript of
what the trainee typed. The same call always gets the same score. Each check reports the line
of the transcript it matched, so a trainee can see why it passed.

## Score and result

- **Score** = points earned / points possible x 100, rounded. Checks that don't apply to a
  scenario (marked "skipped") are left out of both.
- **Result**: 85 or more is _Strong call_, 65 to 84 is _Solid, with gaps_, below 65 is _Needs
  work_.
- Missing any **critical** check makes the result _Needs work_ regardless of points. A call
  sent to the wrong place, under the wrong type, or never sent at all is not a good call.

## Universal checks

These apply to every scenario. The table is kept in sync with the code by a unit test.

| Check                                      | Points | Critical | What it means                                                                                                                  |
| ------------------------------------------ | ------ | -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Asked for the location first               | 10     |          | Your first question asked where the emergency is. If the call drops after that, responders can still be sent.                  |
| Verified the location                      | 10     |          | You read the location back to the caller or confirmed it with a cross street, landmark, unit number or mile marker.            |
| Correct location in CAD                    | 15     | yes      | The CAD location field matches where the emergency actually is.                                                                |
| Callback number in CAD                     | 10     |          | The CAD callback field holds the caller's number (7 or 10 digits).                                                             |
| Correct incident type                      | 10     | yes      | The CAD incident type matches the nature of the emergency.                                                                     |
| Appropriate priority                       | 5      |          | The CAD priority matches the scenario (1 emergency, 2 urgent, 3 routine).                                                      |
| Asked about injuries                       | 5      |          | You asked whether anyone is hurt, breathing or awake.                                                                          |
| Patient count in CAD                       | 5      |          | The CAD patient count matches the number of people hurt. Skipped when the caller cannot know.                                  |
| Asked about scene safety                   | 10     |          | You asked about weapons or hazards before responders arrive.                                                                   |
| Hazards recorded in CAD                    | 5      |          | Every hazard present on scene is flagged in CAD. Skipped when the scenario has none.                                           |
| Sent the call to dispatch                  | 5      | yes      | You pressed Send to dispatch before hanging up.                                                                                |
| Dispatched within the target time          | 10     |          | Time from answering to dispatch was within the scenario's target. Targets allow for typing; they are not real-world standards. |
| Dispatched with location and incident type | 5      |          | When you sent the call, CAD already had the correct location and incident type, so units were not sent blind.                  |

## How the rules read the call

- **Questions** are recognized by the keyword classifier in
  [`src/core/intents.ts`](../src/core/intents.ts). "Asked for the location first" looks at the
  first trainee message that asks anything (a bare "911" doesn't count) and passes if that
  message asks for the location. "911, what's your emergency?" asks about the nature of the
  call first and does not pass.
- **Location** in CAD must contain every token listed in the scenario's `matchTokens`, as whole
  words. Tokens can list alternatives, for example `county|cr`, so "CR 9" and "County Road 9"
  both match while the caller's mistaken "Highway 9" does not.
- **Callback** compares digits only. A 7-digit entry matches the last 7 digits of the caller's
  number; a leading 1 is ignored.
- **Dispatch** is the first press of _Send to dispatch_. Later presses don't move the time.

## Scenario-specific instruction checks

Each scenario lists instructions under `rubric.instructions` with a label, points and one or
more regular expressions. A check passes if any trainee message matches any pattern
(case-insensitive). Examples: "Told the caller to stay out of the house", "Gave CPR
instructions", "Told the caller not to go next door".

## Review items (not scored)

Each scenario also lists `rubric.review` items for the parts of the job that rules can't judge:
taking control of a panicking caller, persistence without escalation, recognizing that gasping is
not normal breathing. They are shown on the scorecard as self-review prompts. With
`ALLOW_MODEL_CALLS=true` and `REVIEW_PROVIDER=anthropic` (never set on the public site), a model rates each as met, partly or not met, with a comment and a
quoted line. Quotes that don't appear verbatim in the transcript are dropped. These ratings are
advisory and never change the score.
