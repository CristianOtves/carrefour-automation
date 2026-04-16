import { expect, type Page } from '@playwright/test';

export class HomePage {
  // Initializes this class with the active Playwright page instance.
  constructor(private readonly page: Page) {}

  // Runs the 'goto' workflow.
  async goto(): Promise<void> {
    await this.page.goto('/promocash/');
  }

  // Runs the 'dismissCookies' workflow.
  async dismissCookies(timeout = 8000): Promise<void> {
    const cookieButton = this.page.getByRole('button', { name: /Accepter les cookies/i });
    await cookieButton.waitFor({ state: 'visible', timeout }).catch(() => {});
    if (await cookieButton.isVisible().catch(() => false)) {
      await cookieButton.click();
      await cookieButton.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
  }

  // Runs the 'openSignIn' workflow.
  async openSignIn(): Promise<void> {
    const signInLink = this.page.locator('a').filter({ hasText: 'Se connecter' });
    await expect(signInLink).toBeVisible();
    await signInLink.click();
  }
}
