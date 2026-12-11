---
name: scenario-test-writer
description: "Write a blackbox integration test for one prooph board Exploration Mode scenario (scenario.json) against a context built on the em-to-code-blueprint. Uses the structured fold trace as execution plan and the scenario test kit in lib/testing. Use when asked to turn a scenario into an integration test, or to check that the implementation behaves like the model."
---

# Scenario Test Writer

Turns one Exploration Mode scenario into an integration test of a context. The model's own run of the scenario
defines the flow, the test replays that flow against the real code and checks the pinned expectations.

## Principle: blackbox

The test looks at the context from the outside. It sends commands and queries through the public surface
(`handle`, `resolve`, and `settle` for automations) and compares what comes back.

It does not need to understand how the context produces a result. Do not read `prepare.ts`, `handle.ts`,
projections, resolvers or `lib/` to predict behavior. Run the test instead, it is the cheapest and most reliable source of truth.

## What you need

1. The scenario: `scenario.json` (clock, initialState, seededEvents, interactions, expectations).
2. The structured trace of the model's run of that scenario (see "Trace").
3. For each command in the trace: its payload type (`commands/<command>/payload.ts`), nothing else.
4. For each information an expectation targets: the registered query name and its query type (`queries.ts`, `information/<info>/query.ts`).
5. `collections.ts` of the context (needed for seeding `initialState` and for `stored` expectations).
6. The element names of the chapter, only for the elements the trace and expectations refer to.
7. An existing scenario test of the repo, if there is one, as style template.

Everything else is off limits until a test run fails and the failure names a file or symbol. Then read only that.
If you need more than 2-3 such lookups, stop and ask the user: it points to a modeling or input problem, not to "read more code".

## Trace

Run the scenario in the model first, then get the trace:

```bash
npx @proophboard/spec-stream scenario test --chapter <id|path> --scenario <id|name>   # must pass, otherwise stop and report
npx @proophboard/spec-stream scenario run  --chapter <id|path> --scenario <id|name> --json
```

Do not write a test for a scenario that is broken in the model.

The trace has `steps` (in flow order) and `deferred`:

| Field | Meaning |
|---|---|
| `steps[].sliceLabel` | The slice, use it to name sections of the test |
| `steps[].ui` | Input captured at the UI element. `source`: `interaction` (recorded in the scenario), `live-input`, or `none` (nothing recorded). `storage` is the captured data |
| `steps[].commands[]` | Commands the fold dispatched in this step, in order |
| `commands[].name`, `payload` | The command and the payload it ran with |
| `commands[].payloadSource` | Where the payload came from, see below |
| `commands[].outcome` | `events`, `no-events`, `rejected`, `threw`, `cascade-exceeded` |
| `commands[].eventIndexes` | Indexes into the run's `events`: the events this command produced, including reactions |
| `commands[].error` | Message if rejected or threw |
| `steps[].automation` | Automation of the step: `kind` is `job` or `reaction`, `authored` tells if it has a play function |
| `deferred[]` | Commands dispatched by automations. `unresolved: true` means no command element matched, it never fires. `firedAtStepIndex` is missing if the playhead never reached it |

### payloadSource decides what you do

| `payloadSource` | Meaning | In the test |
|---|---|---|
| `interaction` | UI storage from the scenario, used as-is | Dispatch it. The payload is the stored data |
| `live-input` | Same, supplied live | Treat like `interaction` |
| `interact` | A play function on the UI element transformed the stored input | Dispatch the traced payload. Add a `// GAP:` that the payload is the result of a model play function |
| `pending` | An automation dispatched it | Do not dispatch it yourself. Assert its effect after the triggering dispatch (the kit waits for `settle()`) |
| `default-empty` | The fold fired the command with `{}` because the scenario has no input for it | **Not a trustworthy dispatch.** The model passes because its play functions are lenient, the real code is usually stricter. Do not copy `{}` into the test. Mark it as GAP |

Other things to treat as GAPs, not as tests:

- `outcome: rejected` that no `rejection` expectation pins.
- A deferred command with `unresolved: true`, or one that never fired.
- A step with a `ui` and no command: it is a query input. If an expectation in that slice reads an information,
  use the `storage` as the query payload. Otherwise ignore it.

## Test kit (`lib/testing`)

Do not write boot code. The kit does it. If the repo has no `lib/testing/`, copy it from the blueprint.

```ts
import {createScenarioKit} from '@lib/testing/scenario-test-kit';
import context from '../../domain/<context>/index';        // default export: {handle, resolve, settle?}
import {services} from '../../domain/<context>/services';
import {collections} from '../../domain/<context>/collections';

const kit = createScenarioKit({
  context,
  services,
  contextName: '<ContextName>',       // PascalCase, as in the registries, e.g. 'TaskManagement'
  clock: scenario.clock,
  collections,
});

beforeEach(() => kit.boot({initialState, seededEvents}));
```

| Call | Use |
|---|---|
| `kit.boot(seed?)` | Fresh in-memory stores (nothing touches disk), clock reset, message factory initialized, seed applied. Call in `beforeEach` |
| `kit.dispatch(name, payload, meta?)` | Send a command through `handle`, then wait for `settle()`. Throws if an automation failed. Returns what `handle` returns, or throws if the context throws on rejection: run it once to see which |
| `kit.query(name, payload?, meta?)` | Send a query through `resolve` |
| `kit.eventsRecordedBy(() => kit.dispatch(...))` | The events appended while the callback ran (for `events` expectations) |
| `kit.summarize(events)` | `[{name, payload}]` without uuids and timestamps |
| `kit.events()` | All events of the context stream |
| `kit.doc(collection, docId)` | Read a stored document (for `stored` expectations) |
| `kit.clock` | Controllable time, see below |
| `kit.eventStore`, `kit.documentStore` | The in-memory stores, if you must |

Names: pass the registry name without the context prefix, in PascalCase and without spaces (`'SetVenue'` for the model's
"Set Venue"). The kit prefixes the context name. `npx app list` shows the registered names.

Options for mismatches between model and code:

- `stateContextName`: the context is named differently in `scenario.initialState` than in the code.
- `docIds`: the real docId is not the identifier of the collection registry, e.g. a combined key.
  Keyed by `'<Context>.<Information>'`, value is `(doc) => string`. Used when seeding `initialState`.
- `meta`: message metadata that is sent with every command and query.
- `streamName`: defaults to `<context_name_snake>_stream`.

### Seeding rules

- `initialState` arrays whose information is in `collections.ts` are inserted into the collection. The registry `identifier` field
  becomes the docId. A document without it aborts the seed with an error: report it, do not work around it.
- Any other `initialState` entry is set as message metadata (`meta[information] = value`) on every command and query.
- `seededEvents` are appended to the context stream. They are not projected: state that projections would build comes from `initialState`.

### Time

The clock is fixed at `scenario.clock`. Move it when the answer depends on time (reveal times, deadlines, delayed jobs):

```ts
kit.clock.set('2026-12-24T18:00:00Z');       // jump
kit.clock.advance('2h');                     // '500ms', '30s', '15m', '2h', '3d' or milliseconds
await kit.clock.atTime('2026-12-24T18:00:00Z', () => kit.query('Venue', {...}));   // run at a time, then restore
```

Commands and queries created afterwards carry that time.

## Procedure

1. Run the model's scenario test. Stop if it fails.
2. Get the trace and read `scenario.json`.
3. Create `src/tests/<kebab-case-context>/<scenario-name>.test.ts`. One `describe` per scenario, one `it` per scenario (the flow is cumulative).
4. At the top: scenario data (clock, initialState, the interaction storages) as constants, then the kit.
5. In the test, walk the trace in step order:
   - command with `interaction` / `live-input` / `interact`: `await kit.dispatch(...)` with the traced payload.
   - `pending` command: no dispatch, assert effects later.
   - `default-empty`: leave it out, put a `// GAP:` comment where it would be.
6. Place each expectation where its slice sits in the flow, not at the end. State is cumulative, a value that is right after step 2 can differ after step 5.
7. Run the test. Fix what the failure message points to.
8. Report GAPs and findings (see below).

## Mapping expectations

| Expectation | Test code |
|---|---|
| `events`, `match: exact` | `expect(kit.summarize(await kit.eventsRecordedBy(() => kit.dispatch(...)))).toEqual([{name: 'Context.EventName', payload}])`. The event name has the context prefix |
| `events`, `match: subset` | `toMatchObject` / `arrayContaining` on the same |
| `information`, `view: read` | `await kit.query(<query>, <payload>)`, then compare. Default `match` is subset: `toMatchObject` / `arrayContaining` |
| `information`, `view: stored` | `await kit.doc(<collection>, <docId>)` and `toMatchObject`. Collection and identifier are in `collections.ts` |
| `rejection` | The dispatch is rejected (throws or returns not ok, as the context does). Compare the message only if the expectation pins one |

An `information` expectation stores the element id, not the query. Take the query that is registered for that information,
and the payload from the nearest preceding `ui.storage` of the trace. If that does not identify a query, it is a GAP.

Do not assert message uuids or timestamps. Values derived from the clock (e.g. "first seen at") are only worth asserting if the real
clock ticks like the model's, which it usually does not: leave them out and say so.

## GAPs and findings

When something cannot be derived from the inputs, write `// GAP: <what, why, what you did instead>` at that place in the test
and list it in the final report. Do not research it, do not guess silently.

Typical GAPs:

- `default-empty` command: the scenario is under-specified (no interaction for that UI element).
- A play function on a UI element (`interact`) shaped the payload.
- Names differ between model and code (context, command, payload fields).
- Expectation without a resolvable query, or a `stored` view without a query.
- Registry identifier does not match the real docId (combined keys).
- Automations or jobs in the flow, but the context has no `settle()`.

A finding is different: the model and the code disagree. The typical case is a model `read()` that ignores something the real system
cares about, such as time. Then the test is red, or it passes only at a different time.
Report it as a finding. Either ask at the time that makes the expectation true (`kit.clock.atTime`) and also assert the other side,
or leave the test red. Never weaken an assertion to make it pass.

## Report

Finish with a short report:

- Test file and result (passed / failed).
- GAPs, one line each.
- Findings (model and code disagree), one line each.
- Lookups beyond the listed inputs, with the reason.

## Do not

- Read internals of the context or `lib/` before a failure asks for it.
- Create commands, events or queries as plain objects. The kit uses the message factory.
- Write to `data/`. The kit replaces the stores with in-memory ones. If `data/` changed after a run, something bypassed the kit.
- Dispatch commands that the scenario never provided input for.
- Modify production code to make a test pass. Report it instead.
