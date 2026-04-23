import { type Page } from '@playwright/test';
// Handles dismiss cookies for the current workflow.
export async function dismissCookies(page: Page, timeout = 8000): Promise<void> {
  const cookieButton = page.getByRole('button', { name: /Accepter les cookies/i }).first();
  await cookieButton.waitFor({ state: 'visible', timeout }).catch(() => {});
  if (await cookieButton.isVisible().catch(() => false)) {
    await cookieButton.click();
    await cookieButton.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  }
}

