import { describe, it, expect } from 'vitest';
import { toSnake } from './snake.js';

describe('toSnake', () => {
  it('converts PascalCase to snake_case', () => {
    expect(toSnake('TodoList')).toBe('todo_list');
    expect(toSnake('User')).toBe('user');
    expect(toSnake('WhoHasASpot')).toBe('who_has_a_spot');
  });
  it('handles acronyms and digits', () => {
    expect(toSnake('JSONParser')).toBe('json_parser');
    expect(toSnake('Order2Items')).toBe('order2_items');
  });
});
