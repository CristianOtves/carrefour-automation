// Returns a non-zero numeric string with at most maxDigits digits.
export function randomDigitsUpTo(maxDigits: number): string {
  if (maxDigits < 1) throw new Error('maxDigits must be at least 1');
  const upperBound = Math.pow(10, maxDigits) - 1;
  const value = Math.floor(Math.random() * upperBound) + 1;
  return String(value);
}

// Escapes regex meta characters so user-visible text can be matched literally.
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Produces a stable index from key+seed so retries select the same option.
export function deterministicIndex(length: number, key: string, seed = process.env.PW_OPTION_SEED ?? 'default'): number {
  if (!Number.isInteger(length) || length <= 0) {
    throw new Error(`deterministicIndex requires a positive length, received: ${length}`);
  }

  const input = `${seed}:${key}`;
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }

  return hash % length;
}

