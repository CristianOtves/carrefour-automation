// Runs the 'randomDigitsUpTo' workflow.
export function randomDigitsUpTo(maxDigits: number): string {
  if (maxDigits < 1) throw new Error('maxDigits must be at least 1');
  const upperBound = Math.pow(10, maxDigits) - 1;
  const value = Math.floor(Math.random() * upperBound) + 1;
  return String(value);
}

// Returns the result of 'escapeRegex'.
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
