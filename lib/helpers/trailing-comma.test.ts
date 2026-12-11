import { describe, it, expect } from 'vitest';
import { ensureTrailingComma } from './trailing-comma.js';

describe('ensureTrailingComma', () => {
  it('adds a comma after a closing brace and keeps trailing whitespace', () => {
    expect(ensureTrailingComma('{\n  "A": {\n    x: 1\n  }\n')).toBe('{\n  "A": {\n    x: 1\n  },\n');
  });
  it('adds a comma after a closing bracket', () => {
    expect(ensureTrailingComma('{\n  "A": [1]\n')).toBe('{\n  "A": [1],\n');
  });
  it('leaves an existing comma untouched', () => {
    const src = '{\n  "A": {\n    x: 1\n  },\n';
    expect(ensureTrailingComma(src)).toBe(src);
  });
  it('leaves empty registries and comment-only registries untouched', () => {
    expect(ensureTrailingComma('{\n')).toBe('{\n');
    expect(ensureTrailingComma('{\n  // register here\n')).toBe('{\n  // register here\n');
  });
});
