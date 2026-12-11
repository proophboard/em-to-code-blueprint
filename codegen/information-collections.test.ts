// Integration tests: `codegen information` registers the projection collection
// in the context's collections.ts (unless --no-projection is set).
// Runs real codegen subprocesses in a sandbox, never against the repo's src/domain.

import {describe, it, expect, beforeAll, afterAll} from 'vitest';
import {readFileSync, rmSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCodegenRunner} from '../bridge/codegen-runner.js';
import {createSandboxProject, type SandboxProject} from '../bridge/testing/sandbox-project.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT = 120_000;

describe('codegen information -> collections.ts', () => {
  let sandbox: SandboxProject;
  let runner: ReturnType<typeof createCodegenRunner>;

  const collectionsPath = () => join(sandbox.domainPath, 'crm', 'collections.ts');
  const readCollections = () => readFileSync(collectionsPath(), 'utf-8');

  beforeAll(async () => {
    sandbox = createSandboxProject(REPO_ROOT);
    runner = createCodegenRunner({cwd: sandbox.root});
    const result = await runner.run(['context', 'Crm']);
    expect(result.ok, result.stderr).toBe(true);
  }, TIMEOUT);

  afterAll(() => sandbox.cleanup());

  it('adds an entry with snake_case collection name to an empty registry', async () => {
    const result = await runner.run(['information', 'Crm', 'TodoList']);
    expect(result.ok, result.stderr).toBe(true);

    const content = readCollections();
    expect(content).toContain('"Crm.TodoList": {\n    collection: "todo_list",\n    identifier: "id"\n  },');
    expect(content).toContain('// register information collections here');
  }, TIMEOUT);

  it('adds a trailing comma to the previous entry when appending a second one', async () => {
    const result = await runner.run(['information', 'Crm', 'UserProfile']);
    expect(result.ok, result.stderr).toBe(true);

    const content = readCollections();
    expect(content).toContain('"Crm.TodoList": {\n    collection: "todo_list",\n    identifier: "id"\n  },');
    expect(content).toContain('"Crm.UserProfile": {\n    collection: "user_profile",\n    identifier: "id"\n  },');
    // Entries keep insertion order
    expect(content.indexOf('Crm.TodoList')).toBeLessThan(content.indexOf('Crm.UserProfile'));
  }, TIMEOUT);

  it('adds the missing comma when the last entry has none', async () => {
    const path = collectionsPath();
    const original = readCollections();
    // Strip the trailing comma of the last entry (hand-edited registry)
    const lastEntryEnd = original.lastIndexOf('},');
    const withoutComma = original.slice(0, lastEntryEnd) + '}' + original.slice(lastEntryEnd + 2);
    const {writeFileSync} = await import('node:fs');
    writeFileSync(path, withoutComma, 'utf-8');

    const result = await runner.run(['information', 'Crm', 'Invoice']);
    expect(result.ok, result.stderr).toBe(true);

    const content = readCollections();
    expect(content).toMatch(/identifier: "id"\n {2}\},\n {2}"Crm\.Invoice"/);
    expect(content).toContain('"Crm.Invoice": {\n    collection: "invoice",\n    identifier: "id"\n  },');
  }, TIMEOUT);

  it('accepts a fully qualified information name', async () => {
    const result = await runner.run(['information', 'Crm', 'Crm.OrderItem']);
    expect(result.ok, result.stderr).toBe(true);
    // Key is the FQCN, value excludes the context
    expect(readCollections()).toContain('"Crm.OrderItem": {\n    collection: "order_item",\n    identifier: "id"\n  },');
  }, TIMEOUT);

  it('does not touch collections.ts with --no-projection', async () => {
    const before = readCollections();
    const result = await runner.run(['information', 'Crm', 'Report', '--no-projection']);
    expect(result.ok, result.stderr).toBe(true);
    expect(readCollections()).toBe(before);
    expect(readCollections()).not.toContain('Crm.Report');
  }, TIMEOUT);

  it('still registers the collection with --no-query', async () => {
    const result = await runner.run(['information', 'Crm', 'AuditLog', '--no-query']);
    expect(result.ok, result.stderr).toBe(true);
    expect(readCollections()).toContain('"Crm.AuditLog": {\n    collection: "audit_log",\n    identifier: "id"\n  },');
  }, TIMEOUT);

  it('creates collections.ts if the context does not have one yet', async () => {
    rmSync(collectionsPath());
    const result = await runner.run(['information', 'Crm', 'Contact']);
    expect(result.ok, result.stderr).toBe(true);

    const content = readCollections();
    expect(content).toContain('import {CollectionRegistry} from "@lib/types/collection-registry";');
    expect(content).toContain('export const collections: CollectionRegistry = {');
    expect(content).toContain('"Crm.Contact": {\n    collection: "contact",\n    identifier: "id"\n  },');
  }, TIMEOUT);

  it('writes a custom identifier passed as optional argument', async () => {
    const result = await runner.run(['information', 'Crm', 'Customer', 'customerId']);
    expect(result.ok, result.stderr).toBe(true);
    expect(readCollections()).toContain('"Crm.Customer": {\n    collection: "customer",\n    identifier: "customerId"\n  },');
  }, TIMEOUT);

  it('accepts the identifier together with flags', async () => {
    const result = await runner.run(['information', 'Crm', 'Lead', '--no-query', 'leadId']);
    expect(result.ok, result.stderr).toBe(true);
    expect(readCollections()).toContain('"Crm.Lead": {\n    collection: "lead",\n    identifier: "leadId"\n  },');
  }, TIMEOUT);
});
