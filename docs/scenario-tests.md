# Scenario Tests

Scenario tests are integration tests of a context, derived from the scenarios of your Event Model.

A scenario describes a flow (initial state, user input, expected outcome). prooph board runs it against the model.
The scenario test replays the same flow against your real code and checks the same expectations. This shows
whether the implementation behaves like the model.

## Prerequisites

Scenario tests depend on **model scenarios**, which you create in prooph board's
[Exploration Mode](https://flow.prooph-board.com/docs/exploration-mode). Without a scenario with pinned expectations there is nothing to derive a test from.

To run the model's scenarios locally, [spec-stream](https://github.com/proophboard/spec-stream) must sync the model
into the local filesystem. The scenarios are then executed with the exploration runtime through `spec-stream scenario ...`.

### Set up spec-stream

Add local sync to `proophboard.spec-stream.json`:

```json
{
  "localSync": { "enabled": true, "dir": ".spec-stream/model" }
}
```

Then sync the model (needs your prooph board API key, see [bridge.md](bridge.md) for the `.env` setup):

```bash
npx @proophboard/spec-stream run
```

The chapters and scenarios are now in the configured `dir`. If that directory is inside your TypeScript project, exclude it from `tsc`
(e.g. `"exclude": ["node_modules", "model"]` in `tsconfig.json` for `"dir": "model"`): the play functions in it are type checked against the runtime's virtual types, not against your code.

### Check the scenario in the model

```bash
npx @proophboard/spec-stream scenario test --chapter <id|path> --scenario <id|name>
npx @proophboard/spec-stream scenario run  --chapter <id|path> --scenario <id|name> --json
```

- `scenario test` runs the scenario and evaluates its expectations. It must pass before you write a test for it.
- `scenario run --json` prints the **fold trace**: the flow the runtime walked, step by step.

## How it works

```
scenario in prooph board (Exploration Mode)
        │  spec-stream run          (sync model to ./model)
        ▼
scenario.json + chapter
        │  spec-stream scenario run --json
        ▼
fold trace: steps, commands, payloads, where each payload came from
        │  (agent skill: skills/scenario-test-writer/SKILL.md)
        ▼
src/tests/<context>/<scenario>.test.ts      uses lib/testing
        │  vitest
        ▼
real context: handle(), resolve(), settle()
```

The test is a **blackbox test**. It only uses the public surface of the context:
`handle` (commands), `resolve` (queries) and `settle` (wait for in-process automations).
It never looks into prepare, handle or projections.

### The fold trace

The trace is the execution plan of the test. For each step it tells which command was dispatched, with which payload and
where the payload came from (`payloadSource`):

| `payloadSource` | Meaning |
|---|---|
| `interaction`, `live-input` | The input that was recorded in the scenario, used as-is |
| `interact` | A play function on the UI element transformed the input |
| `pending` | An automation dispatched the command |
| `default-empty` | The scenario has no input for this command, the runtime fired it with `{}` |

`default-empty` is a warning: the model's play functions are lenient, so the scenario passes in the model, but your real command
will most likely reject an empty payload. Such a step is a gap in the scenario, not something to test.

### The test kit

`lib/testing/` contains the shared setup, so a test only holds the scenario data, the flow and the expectations:

- `scenario-test-kit.ts`: `createScenarioKit(...)` with `boot` (fresh in-memory stores, nothing is written to `data/`), `dispatch` (sends a command and waits for `settle()`),
  `query`, `eventsRecordedBy`, `doc` and a controllable `clock`.
- `controllable-clock.ts`: `set`, `advance` and `atTime`, to test time-dependent behavior (reveal times, deadlines, delayed jobs).

```ts
const kit = createScenarioKit({context, services, contextName: 'TaskManagement', clock: '2026-10-06T21:27:00Z', collections});

beforeEach(() => kit.boot({initialState}));

it('adds the todo', async () => {
  await kit.dispatch('AddTodo', {todoId: 't-001', title: 'Buy Milk', owner: 'alex'});

  expect(await kit.query('TodoList')).toEqual([expect.objectContaining({todoId: 't-001'})]);
});
```

`settle()` must be exported by the context (`export default {handle, resolve, settle}`). New contexts from the template have it.
A context that was generated earlier needs the same change as the template (`blueprint/domain/__context__/index.ts`): an `AutomationTracker` around job scheduling and inline automations, and `settle` in the default export. `settle()` itself is described in [cli.md](cli.md).

### Seeding

| Scenario | Test |
|---|---|
| `clock` | Fixed clock for all messages |
| `initialState` array of an information that is in `collections.ts` | Inserted into the collection. The registry `identifier` becomes the `docId`. A document without it aborts |
| other `initialState` | Message metadata on every command and query |
| `seededEvents` | Appended to the context's event stream (not projected) |

## Write a scenario test

Scenario tests are written by an agent that follows [skills/scenario-test-writer/SKILL.md](../skills/scenario-test-writer/SKILL.md).
Ask it to write a test for a scenario, for example:

> Write a scenario test for the scenario "Add first Todo" of chapter `<id>`.

Tests go to `src/tests/<kebab-case-context>/<scenario-name>.test.ts` and run with the normal test runner:

```bash
npx vitest run src/tests
```

The agent marks everything it could not derive with `// GAP:` and reports it. Two kinds of results are worth your attention:

- **GAP**: the scenario or the model does not contain enough information (missing input, query, identifier).
  Fix it in the model, then regenerate the test.
- **Finding**: model and code disagree, e.g. the model's `read()` ignores time but the implementation does not.
  The test is red or only passes at a different time. Decide which side is right.

## Limits

- Scenario tests check what the scenario pins. They do not replace unit tests of business rules.
- The flow is replayed from the model's trace. If you change the scenario, run the model test first and update the scenario test.
- Delayed jobs and `settle()` only cover in-process automations.
