# Scenario → Integration Test: Analysis

Status: **analysis only, no decision taken.** Written 2026-12-11 to be revisited.
Open question: deterministic `codegen` command vs. agent skill vs. a hybrid.

`scenario.json` in this folder is a sample scenario ("Add first Todo", context `TodoManagement`).

## Goal

Turn a chapter scenario from prooph board Exploration Mode into an integration test that runs against the real context implementation, using the in-memory document store and event store.

Proposed input: `chapterId`, plus an optional path to a local model folder (spec-stream sync). Without a path, scenarios are fetched from the prooph board API.

## Sources reviewed

- `../spec-stream`: `docs/local-scenario-runner.md`, `skills/local-model/MODEL_SCHEMA.md`, `src/scenario/loadChapter.ts`, `src/scenario/run.ts`
- `../eventflow-designer/packages/exploration-runtime/src`: `runtimeSteps.ts`, `types/exploration.ts`, `playFunction/clock.ts`, `index.ts`, and `playFunction/runtimeFold.ts` up to the job/`process` handling
- This repo: `lib/message-factory/message-factory.ts`, `codegen/context.ts`, `blueprint/domain/__context__/index.es.ts.tpl`, `collections.ts`, `lib/types/collection-registry.ts`

**Not read** (anything below touching these is unverified): the rest of `runtimeFold.ts` (after job `process` handling), `scenarioRunner.ts` (expectation evaluation), `connectionRules.ts`, `services.ts`, `events.ts`, the job queue, `bridge/naming.ts`, and how the prooph board API returns scenarios.

The runtime source lives in `../eventflow-designer/packages/exploration-runtime` and **can be modified**.

## How the runtime works (relevant facts)

- A scenario holds `clock`, `initialState`, `seededEvents`, `interactions` (captured UI input) and `expectations`. It does not hold the flow.
- The flow is derived from the chapter. `deriveRuntimeSteps` makes a slice a step if it has a UI, an automation or an event element.
- State is keyed `state[Context][Element]` via `toClassName()`. The runtime records seeded events in `$events` but does **not** project them. Projections come only from `initialState`.
- For each command in a step, the fold chooses the source in this order:
  1. a pending command deferred by an automation (`react` or `process`)
  2. an authored `interact()` on the UI element driving the command
  3. UI storage routed to the command (storage becomes the payload as-is)
  4. an empty payload
- `interactions` are keyed by `uiElementId`. The `stepIndex` form is deprecated.
- Automation `react` and `process` commands are deferred ("pending") and fire when the playhead reaches the target command's slice.
- Default `decide` emits the connected event(s) with the command payload. Default `apply` merges the payload into the connected Information.
- `DeterministicClock`:
  - fixed base time from the scenario clock
  - auto-ticks 1000 ms per produced event
  - `uuid()` is a hash of (clock ms, call counter), not random
  - it is exported from the runtime package
- Expectation kinds: `events` (default match `exact`), `information` (default `subset`, view `stored` or `read`), `rejection` (message).
- `runScenario` / `runAllScenarios` exist as the runtime's test oracle.

## Mapping to this blueprint

| Scenario element | Test setup / action |
|---|---|
| `clock` | Initialize `messageFactory` with a fixed clock and a deterministic uuid generator. |
| `seededEvents` | Create with `messageFactory().makeEvent(...)` and append to the context stream (`<context_snake>_stream`, e.g. `todo_management_stream`). |
| `initialState` array entry with a `collections.ts` entry | Insert each element into the collection, mapping the `identifier` field to `docId`. If an element lacks the identifier, abort generation with an error. |
| `initialState` entry without a registry match | Provide as message metadata on every command and query (assumed to be app-layer data such as an authenticated user). |
| `interactions` | Become command payloads, optionally transformed by the UI's `interact` play function. |
| `expectations` | Assertions against the event store and document store, or against query results. |

## Where it gets hard

1. **Driver classification.** The fold fires a command with an empty payload when nothing else drives it. In the real system an automation-driven command fires itself, so a naive generated test would dispatch it twice. Each command needs a driver kind: `ui`, `automation` or `none`.
2. **`interact` play functions** are user-authored TypeScript that call ambient `uuid()` / `now()`. The codegen would need to inline them (transpiled, with a clock shim) or emit a `@todo`.
3. **Inline automations are not awaitable.** `index.es.ts.tpl` runs `automate.forEach(async ...)` fire-and-forget and swallows errors, so a test cannot deterministically wait for automation-driven commands. This needs a blueprint change (await them, or expose a flush). Jobs would need an explicit "run jobs now" step.
4. **Determinism is only partial.**
   - The runtime auto-ticks the clock per event, so a fixed test clock will not reproduce pinned timestamps.
   - `messageFactory` consumes a uuid for every command, event and query, so its counter diverges from the play-function world.
   - Recommendation: do not assert timestamps or message uuids. Pin domain IDs only if needed, and only with a separate generator called in the same order.
5. **Expectations.**
   - `events`: the runtime attributes events per slice. The test would diff the event store after each dispatch.
   - `information`: needs a query payload. Candidate default is the storage of the UI on the read slice (mirrors `$input`); otherwise `@todo`.
   - `stored` vs `read` needs a mapping decision.
   - `rejection` only matches if the real implementation throws the same message as the play function's `reject()`.
6. **Bootstrapping details.**
   - Seeded events carry their own `context`, so each belongs in that context's stream. Non-event-sourced contexts have no stream.
   - Use `toClassName()` when matching `initialState` keys against `collections.ts`.
   - Metadata shape is ambiguous: `{"user": {"name": "Alex", "id": "usr-123"}}` reads as context `user` with elements `name` and `id` in the runtime. Needs a decision.
   - An array-valued information without a registry entry is likely a mistake. Proposal: fail loudly instead of routing it to metadata.
7. **Loader duplication.** Chapter and scenario loading from disk lives in spec-stream, not the runtime package.

Small finding: spec-stream's `MODEL_SCHEMA.md` still documents `interactions` with `stepIndex`, while the runtime marks it deprecated in favor of `uiElementId`.

## Options

### A. Deterministic codegen, plan derived by the runtime

- Add `deriveScenarioPlan(chapter, scenario)` to the runtime. It returns a serializable plan:
  - setup: clock, initial state, seeded events
  - steps: driver kind, command, payload source, assertions
  - `unsupported` markers
- `codegen scenario <chapterId> [--model <path>]` becomes a pure plan → vitest emitter, snapshot-testable like the bridge planner.
- Pros: reuses the fold's connection rules so there is no drift; reproducible output; fits the existing codegen approach.
- Cons: runtime changes in another repo; blueprint changes (awaitable automations); many edge cases surface as `@todo`; loader must move or be duplicated.

### B. Deterministic codegen, plan derived inside the blueprint

- Same emitter, but the blueprint re-implements step derivation and connection rules.
- Pros: no runtime change.
- Cons: duplicates fold logic and will drift. Not recommended.

### C. Agent skill only

- A skill teaches an agent the mapping above. The agent writes the integration tests and adapts to unknowns.
- Pros: no runtime or blueprint changes up front; handles `interact` functions and odd flows flexibly.
- Cons: not reproducible; non-deterministic output; harder to keep in sync with the model; conflicts with the repo's "do not create files by hand / minimize blast radius" stance in `AGENTS.md`, unless the skill is constrained.

### D. Hybrid (leading candidate if we proceed)

- A deterministic part: scaffolding and the clear cases (setup, seeding, UI-storage-driven commands, `events` and `information` assertions).
- An agent part: fills `@todo` markers (`interact` functions, ambiguous query payloads, automations/jobs) and triages failing tests.
- Rule: if a test fails because the model is wrong, fix the model (scenario or play function) and regenerate. Do not hand-edit the generated test.

## Possible precondition

Run the runtime's `runScenario` oracle first and refuse to generate if the scenario is already broken in the model.

## Open questions

1. Is the effort justified, or should we start with option C (skill) and learn which parts are worth automating?
2. One test file per scenario, per chapter, or selectable with `--scenario`?
3. Shape of non-collection initial state as message metadata.
4. Are we willing to change `handle()` so inline automations can be awaited?
5. Plan IR in the runtime (A) or in the blueprint (B)?
6. Where should chapter/scenario loading live so both spec-stream and the blueprint can use it?
7. Where do generated tests live, and how are they marked as generated?

## Next steps (when revisited)

- Decide A / C / D.
- If A or D: write a spec in the format of `specs/bridge/` (implementation steps, tests, acceptance checks).
- Before that, read what this analysis skipped: `scenarioRunner.ts`, `connectionRules.ts`, and the context `services.ts`/`events.ts`. Then spike one scenario by hand (the sample `scenario.json`) to see what a generated test would look like.
