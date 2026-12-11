import { toKebab } from './kebab.js';

/**
 * Converts a PascalCase/camelCase name to snake_case.
 *   "TodoList" -> "todo_list"
 *   "JSONParser" -> "json_parser"
 */
export function toSnake(name: string): string {
  return toKebab(name).replace(/-/g, '_');
}
