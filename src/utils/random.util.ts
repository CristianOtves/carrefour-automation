const scopedCounters = new Map<string, number>();

// Uses TEST_DATA_SEED for reproducible test data when set; otherwise preserves current unique-data behavior.
export function controlledRandom(scope = 'default'): number {
  const seed = process.env.TEST_DATA_SEED?.trim();
  if (!seed) return Math.random();

  const nextCount = (scopedCounters.get(scope) ?? 0) + 1;
  scopedCounters.set(scope, nextCount);
  return seededUnitInterval(`${seed}:${scope}:${nextCount}`);
}

export function randomItem<T>(items: readonly T[], scope: string): T {
  if (items.length === 0) {
    throw new Error(`randomItem requires at least one item for scope "${scope}".`);
  }
  return items[Math.floor(controlledRandom(scope) * items.length)];
}

// Returns a non-zero numeric string with at most maxDigits digits.
export function randomDigitsUpTo(maxDigits: number, scope = 'random-digits-up-to'): string {
  if (maxDigits < 1) throw new Error('maxDigits must be at least 1');
  const upperBound = Math.pow(10, maxDigits) - 1;
  const value = Math.floor(controlledRandom(scope) * upperBound) + 1;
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

function seededUnitInterval(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }

  h += 0x6d2b79f5;
  let t = Math.imul(h ^ (h >>> 15), 1 | h);
  t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

