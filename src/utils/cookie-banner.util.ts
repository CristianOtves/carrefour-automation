import { type Page } from '@playwright/test';
import { optionalOnTimeout, warnOnFailure } from './soft-failure.util';
// Handles dismiss cookies for the current workflow.
export async function dismissCookies(page: Page, timeout = 8000): Promise<void> {
  const cookieButton = page.getByRole('button', { name: /Accepter les cookies/i }).first();
  const visibleButton = await optionalOnTimeout('Cookie banner did not become visible before timeout', () =>
    cookieButton.waitFor({ state: 'visible', timeout }).then(() => cookieButton)
  );
  if (!visibleButton) return;

  await cookieButton.click();
  await warnOnFailure('Cookie banner did not hide after accepting cookies', () =>
    cookieButton.waitFor({ state: 'hidden', timeout: 5000 })
  );
}

