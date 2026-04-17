// Handles random digits up to for the current workflow.
export function randomDigitsUpTo(maxDigits: number): string {
  if (maxDigits < 1) throw new Error('maxDigits must be at least 1');
  const upperBound = Math.pow(10, maxDigits) - 1;
  const value = Math.floor(Math.random() * upperBound) + 1;
  return String(value);
}
// Builds or transforms data for escape regex.
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

