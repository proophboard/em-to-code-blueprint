/**
 * Make sure the last entry of a registry object literal ends with a comma,
 * so a new entry can be appended. Leaves empty registries (`{` or only comments) untouched.
 *
 * @param beforeClosingBrace Registry source up to (excluding) the closing brace.
 */
export function ensureTrailingComma(beforeClosingBrace: string): string {
  const trimmed = beforeClosingBrace.replace(/\s+$/, '');
  const trailingWhitespace = beforeClosingBrace.slice(trimmed.length);
  if (trimmed.endsWith('}') || trimmed.endsWith(']')) {
    return trimmed + ',' + trailingWhitespace;
  }
  return beforeClosingBrace;
}
