/**
 * HAND-WRITTEN EXAMPLE 1 of a scenario integration test (blackbox), on the scenario test kit (lib/testing).
 * Derived from specs/scenarios/scenario.json ("Add first Todo"). See specs/scenarios/skill-draft-scenario-test-writer.md.
 *
 * The scenario is modeled for context "TodoManagement" (commands: add todo, complete todo). The only context in this repo
 * is "TaskManagement" (command: AddTodo). So the first half of the scenario is mapped onto it and the rest is a todo.
 * "GAP:" marks everything that could not be derived and needed a decision.
 */
import {beforeEach, describe, expect, it} from 'vitest';
import {createScenarioKit} from '@lib/testing/scenario-test-kit';
import context from '../../domain/task-management/index';
import {services} from '../../domain/task-management/services';

/* Scenario data (scenario.json) */
const scenario = {
  clock: '2026-10-06T21:27:00+00:00',
  initialState: {TodoManagement: {TodoList: [] as Array<Record<string, unknown>>}},
  // interactions in flow order (keyed by UI element id in scenario.json)
  interactions: {
    addTodoForm: {title: 'Buy Milk', until: '2026-10-06'},
    pickTodo: {todoId: 't-001'},
  },
};

const kit = createScenarioKit({
  context,
  services,
  contextName: 'TaskManagement',
  clock: scenario.clock,
  // GAP: the model says "TodoManagement", the code context is "TaskManagement". Modeling problem, made visible here.
  stateContextName: 'TodoManagement',
  // GAP: task-management has no collections.ts (prepare/apply hardcode 'todo_collection'), so the registry is written by hand
  collections: {'TodoManagement.TodoList': {collection: 'todo_collection', identifier: 'todoId'}},
});

describe('Scenario: Add first Todo', () => {
  beforeEach(() => kit.boot({initialState: scenario.initialState}));

  it('adds the todo and shows it in the todo list', async () => {
    // GAP: "UI storage -> payload" is only a pass-through without a UI play function. AddTodo needs todoId + owner,
    // the storage has title + until. todoId comes from the 2nd interaction, owner is invented, until -> deadline is a guess.
    await kit.dispatch('AddTodo', {
      todoId: scenario.interactions.pickTodo.todoId,
      title: scenario.interactions.addTodoForm.title,
      owner: 'alex',
      deadline: new Date(scenario.interactions.addTodoForm.until),
    });

    // expectation 1 (information, view: read, subset)
    // GAP: the expectation stores only the element id, not the query. Query "TodoList" without filter is the guess.
    expect(await kit.query('TodoList')).toEqual([
      expect.objectContaining({todoId: 't-001', title: 'Buy Milk', status: 'open'}),
    ]);
  });

  it('rejects a second todo with the same title (not in scenario.json, shows seeded initialState)', async () => {
    await kit.boot({
      initialState: {
        TodoManagement: {TodoList: [{todoId: 't-000', title: 'Buy Milk', owner: 'alex', status: 'open'}]},
      },
    });

    await expect(kit.dispatch('AddTodo', {todoId: 't-001', title: 'Buy Milk', owner: 'alex'}))
      .rejects.toThrow('Todo with same title already exists');
  });

  it('aborts seeding when a document has no identifier', async () => {
    await expect(kit.boot({initialState: {TodoManagement: {TodoList: [{title: 'No id'}]}}}))
      .rejects.toThrow('has no "todoId"');
  });

  // expectation 2 (status "done") needs a "complete todo" command, which task-management does not have
  it.todo('marks the todo as done (needs a command that task-management does not have)');
});
