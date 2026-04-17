import { expect, type Locator } from '@playwright/test';

type PollVisibilityOptions = {
  timeout?: number;
  intervals?: number[];
  message?: string;
};

const DEFAULT_INTERVALS = [250, 500, 1000, 2000];

// Returns true when any matching locator is visible before timeout.
export async function pollAnyVisible(locator: Locator, options: PollVisibilityOptions = {}): Promise<boolean> {
  const { timeout = 10000, intervals = DEFAULT_INTERVALS, message = 'Waiting for at least one visible element.' } =
    options;

  try {
    await expect
      .poll(
        async () => {
          const count = await locator.count().catch(() => 0);
          for (let i = 0; i < count; i++) {
            if (await locator.nth(i).isVisible().catch(() => false)) return true;
          }
          return false;
        },
        { timeout, intervals, message }
      )
      .toBe(true);
    return true;
  } catch {
    return false;
  }
}

// Waits until a locator is not visible.
export async function waitUntilHidden(locator: Locator, options: PollVisibilityOptions = {}): Promise<void> {
  const { timeout = 10000, intervals = DEFAULT_INTERVALS, message = 'Waiting for element to become hidden.' } =
    options;

  await expect
    .poll(async () => !(await locator.isVisible().catch(() => false)), { timeout, intervals, message })
    .toBe(true);
}
