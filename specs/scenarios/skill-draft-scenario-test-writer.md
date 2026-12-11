---
name: scenario-test-writer
description: "DRAFT. Write a blackbox integration test for one Exploration Mode scenario of a chapter. Use when asked to turn a prooph board scenario (scenario.json) into an integration test against a context of this blueprint."
status: draft
---

# Scenario Test Writer (draft)

Status: first draft, written 2026-12-11 after a hand-written example went wrong in process (see "Origin").
Related: `analysis.md` (options A-D), `scenario.json` (sample).

## Core principle: blackbox

An integration test looks at the system from the OUTSIDE. It sends commands and queries through the public
surface of the context (`handle`, `resolve`, plus `settle` for automations) and compares what comes back.

It does **not** need to understand how the system produces the result. If you catch yourself reading
`prepare.ts`, `handle.ts`, projections or `lib/` to "predict" what will happen: stop. Run the test instead.
The test run is the cheapest and most reliable source of truth.

Reading internals costs a lot of tokens and adds nothing that a failing or passing run does not show faster.

## Origin of this rule

While hand-writing the first test for the AdventVibes "Manage Party" scenario, the agent read every command's
`prepare`/`handle`, projections, a query resolver, store and clock libs, and existing tests of the repo, to understand the logic.
None of that was needed. The scenario, the element list of the chapter, the payload types and the query names were enough.
The first scenario run in the model (`spec-stream scenario test`) had already shown that the flow works.

## Inputs (read these, nothing else, up front)

0. **The execution trace of the model's own scenario run. This is the primary input.**
   `spec-stream scenario run --verbose --chapter <id|path> --scenario <id|name>` prints the flow the runtime walked:
   ordered steps (slice, UI, command, events), the captured storage per UI (`$input <- step N storage`),
   each decide result with event payloads, and rejections. That is the execution plan, produced by the same fold
   that defines the scenario, so it cannot drift from the model. Read it first and derive the act/assert part from it.
   Filter the noise (`apply` / `read` lines) before reading.
   Today the trace is free text. Target: a structured JSON trace (see "Trace format wish" below).
1. `scenario.json`: clock, initialState, seededEvents, interactions, expectations.
2. The chapter's element list: for each slice the element names and types, and which UI element has a play function.
   A compact one-line-per-element listing is enough; do not open every `element.json` by hand.
3. Per command that the interactions drive: its `payload.ts` (type only).
4. Per information that an expectation targets: its `query.ts` (type only) and the registered query name in `queries.ts`.
5. `collections.ts` of the context (needed for seeding initialState).
6. One existing scenario test in the repo, if there is one, as the style template.

That is all. Everything else is off limits until a test run fails and points at it.

### Reading the trace: payload source matters

The fold dispatches EVERY command it meets, not only those with a stored interaction. A command without
captured input is fired with an empty payload (`{}`), because the model's play functions are lenient and the run still passes.
In the AdventVibes example (8 interactions) the trace showed this for Count Me In ("Guest comes back"), Start Referrals,
Start Raffle and the second Set Entry Rules; Check In was even rejected (`not-in`) while the scenario still passed.

Rules for the skill:

- A step whose payload comes from a stored interaction is a real dispatch: put it into the test.
- A step that fired with an empty or partial payload and has no interaction is NOT a trustworthy dispatch. Do not
  copy the empty payload into the test. Report it as a GAP: "scenario under-specified: no interaction for <UI element>".
  Real implementations are usually stricter than play functions and would reject the empty command.
- A rejection in the trace that no `rejection` expectation pins is a GAP, not an expectation.
- Events in the trace are the blackbox assertion candidates for the real system (compare names and the payload fields
  the scenario pins, not message uuids or timestamps).

### Trace format wish (for the runtime)

A structured trace from the same fold, e.g. `scenario run --json` or `scenario trace`. One entry per step:

```json
{
  "step": 4,
  "slice": {"id": "...", "label": "Count me in"},
  "ui": {"id": "...", "name": "Guest says: Yes"},
  "command": {"name": "Count Me In", "payload": {"party": "p1", "person": "astrid"}, "payloadSource": "interaction"},
  "events": [{"name": "Guest Signed In", "payload": {"party": "p1", "person": "astrid", "partySlot": "taken"}}],
  "error": null,
  "expectations": ["99e9f93e-..."]
}
```

`payloadSource` is one of `interaction`, `interact` (authored play function transformed the input), `pending`
(dispatched by an automation) or `default-empty`. `default-empty` is the explicit warning that turns into a GAP.

## Do NOT read (unless a failure points there)

- `prepare.ts`, `handle.ts` of commands
- projection `prepare.ts` / `apply.ts`
- query `resolve.ts`
- anything in `lib/` (stores, clocks, uuid generators, filters, message factory)
- other contexts, bridge, codegen, docs

Allowed trigger to read a specific file: the test fails and the error message names it or the symbol in it.
Then read only that file.

## Test kit and destination (decided 2026-12-11)

- **Destination:** `src/tests/<kebab-case-context>/<scenario-name>.test.ts`, e.g. `src/tests/advent-vibes/scenario-manage-party.test.ts`.
- **Do not write boot code.** Use the kit `lib/testing/scenario-test-kit.ts`:

  ```ts
  const kit = createScenarioKit({context, services, contextName: 'AdventVibes', clock: scenario.clock, collections});
  beforeEach(() => kit.boot({initialState, seededEvents}));
  await kit.dispatch('SetVenue', payload);                 // waits for settle(), throws on failed automations
  await kit.query('Venue', {party, person});
  await kit.eventsRecordedBy(() => kit.dispatch(...));     // "events" expectations
  await kit.doc('parties', 'p1');                          // "stored" view expectations
  ```

  Options for known mismatches: `stateContextName` (model and code name the context differently),
  `docIds` (real docId is not the registry identifier, e.g. `${party}-${person}`), `meta` (always sent, e.g. a user).
  The test file then contains only scenario data, the flow and the pinned expectations.
- **Time is a first-class tool:** `kit.clock.set(at)`, `kit.clock.advance('2h')`, `kit.clock.atTime(at, () => ...)`.
  The message factory asks the clock for every message, so `createdAt` of commands and queries follows it.
  Use it whenever the real system's answer depends on time: reveal times, deadlines, delayed jobs.
- **Each repo has its own copy of `lib/`.** The kit (`lib/testing/`) must be copied into repos that do not have it yet.

### GAP type: the model's play function is more lenient than the implementation

Seen in the AdventVibes "Reveal Venue" expectation: the model's `read()` returns the venue for any guest with a slot and ignores
time. The real system reveals it from `revealAt` on (or `earlyBirdRule` hours before) and answers `null` at the scenario clock.
This is a finding, not a test bug. Report it, and either ask at the time that makes the expectation true (`kit.clock.atTime`)
and also assert the other side (`null` before), or leave the test red. Do not weaken the assertion silently.

## Procedure

1. **Check the model first.** Run the model's own scenario test (`spec-stream scenario test`). If the scenario is already
   broken there, stop and report. Do not write a test for a broken scenario.
2. **Get the trace.** Run `spec-stream scenario run --verbose ...` (drop the `apply` / `read` lines). Derive the flow from it:
   each step with a stored interaction and a command is one dispatch, the interaction `storage` is the command payload as-is.
   Steps with `payloadSource` = default-empty, or a UI element with a play function (`interact`), become GAPs (see "Reading the trace").
   Use the chapter listing only to fill in what the trace does not show (element names, play-function flags).
3. **Write the test file** in `src/tests/<kebab-case-context>/<scenario-name>.test.ts`, one `describe` per scenario, on the kit
   (see "Test kit and destination"). The kit does boot and seeding (fresh in-memory stores, fixed clock, message factory,
   `initialState` into collections via `collections.ts` and abort on a missing identifier, other state as `meta`, `seededEvents` into the stream),
   so the file only holds:
   - scenario data (clock, initialState, interactions)
   - act: one `kit.dispatch` per driven command, in flow order (waits for `settle()`)
   - assert: pinned expectations at the point of the flow where their slice sits; use `kit.clock.atTime` when the answer depends on time
4. **Run it.** Fix only what the failure message points to.
5. **Report GAPs** instead of guessing (see below).

## Mapping rules (from the first two examples)

| Scenario element | Test code |
|---|---|
| `clock` | fixed clock for the message factory |
| `seededEvents` | message factory events appended to the context stream |
| `initialState` array + collection registry entry | insert docs, `identifier` field becomes docId; missing identifier aborts |
| `initialState` otherwise | message metadata of every command and query |
| `interactions` | command payloads in flow order |
| `expectations kind=events` | diff the event store after the dispatch of that slice |
| `expectations kind=information` | one query against the information, subset match |
| `expectations kind=rejection` | expect the dispatch to throw, compare message only if the model pins one |

Do not assert message uuids or timestamps.

## GAPs: write them down, do not research them

If something cannot be derived from the inputs above, add a `// GAP:` comment at that place and list it in the
final report. Known gaps so far:

- Model and code names differ (context, commands, payload fields).
- A UI element has an `interact` play function.
- An information expectation stores only an element id, not the query name and payload. Default: the query whose name
  matches the information, payload from the nearest preceding interaction storage; otherwise GAP.
- A registry identifier does not fit the real docId (e.g. combined key); the seed must use the real docId.
- `stored` vs `read` view of an expectation.
- Automations or jobs in the flow (needs `settle()` in the context).

## Token budget (hard rule)

- Inputs listed above: read once.
- Reading anything else needs a concrete failure that names it.
- If the test needs more than 2-3 such lookups, stop and ask the user. It is a sign for a modeling or input problem,
  not for "read more code".

## Open questions for the real skill

- ~~Should the boot/seed part live in a shared typed helper in `lib/`?~~ Yes, done: `lib/testing/scenario-test-kit.ts`. The kit must be copied into repos whose `lib/` does not have it (each repo has its own copy).
- ~~Where do the tests live?~~ `src/tests/<kebab-case-context>/`. How they are marked as scenario tests is still open (file name `scenario-*.test.ts` is used so far).
- How does the skill get the chapter listing without reading dozens of files (a small script that prints it)?
- Frontmatter and trigger wording once this becomes a real skill (see the existing skills for format).
