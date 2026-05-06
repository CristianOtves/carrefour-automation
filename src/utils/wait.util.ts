import { expect, type Locator } from '@playwright/test';

type PollVisibilityOptions = {
  timeout?: number;
  intervals?: number[];
  message?: string;
};

type PollUntilOptions<T> = {
  timeout?: number;
  intervals?: number[];
  message?: string;
  expected?: T;
};

const DEFAULT_INTERVALS = [250, 500, 1000, 2000];

// Use only for deliberate non-DOM retry pacing, not as a page readiness check.
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Centralized expect.poll wrapper for Salesforce's async/dynamic rendering.
export async function pollUntil<T>(
  callback: () => Promise<T> | T,
  options: PollUntilOptions<T> = {}
): Promise<T> {
  const {
    timeout = 10000,
    intervals = DEFAULT_INTERVALS,
    message = 'Waiting for polled condition.',
    expected = true as T,
  } = options;

  await expect.poll(callback, { timeout, intervals, message }).toBe(expected);
  return expected;
}

// Returns true when any matching locator is visible before timeout.
export async function pollAnyVisible(locator: Locator, options: PollVisibilityOptions = {}): Promise<boolean> {
  const { timeout = 10000, intervals = DEFAULT_INTERVALS, message = 'Waiting for at least one visible element.' } =
    options;

  try {
    await pollUntil(
      async () => {
        const count = await locator.count().catch(() => 0);
        for (let i = 0; i < count; i++) {
          if (await locator.nth(i).isVisible().catch(() => false)) return true;
        }
        return false;
      },
      { timeout, intervals, message }
    );
    return true;
  } catch {
    return false;
  }
}

// Waits until a locator is not visible.
export async function waitUntilHidden(locator: Locator, options: PollVisibilityOptions = {}): Promise<void> {
  const { timeout = 10000, intervals = DEFAULT_INTERVALS, message = 'Waiting for element to become hidden.' } =
    options;

  await pollUntil(() => locator.isVisible().then((visible) => !visible).catch(() => true), {
    timeout,
    intervals,
    message,
  });
}
