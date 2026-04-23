// Normalizes inline text by collapsing whitespace for resilient comparisons.
export function normalizeInline(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}
