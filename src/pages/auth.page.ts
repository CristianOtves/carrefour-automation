import { expect, type Page } from '@playwright/test';

export class AuthPage {
  // Initializes this class with the active Playwright page instance.
  constructor(private readonly page: Page) {}

  // Runs the 'dismissCookies' workflow.
  async dismissCookies(timeout = 8000): Promise<void> {
    const cookieButton = this.page.getByRole('button', { name: /Accepter les cookies/i });
    await cookieButton.waitFor({ state: 'visible', timeout }).catch(() => {});
    if (await cookieButton.isVisible().catch(() => false)) {
      await cookieButton.click();
      await cookieButton.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
  }

  // Runs the 'openCreateAccount' workflow.
  async openCreateAccount(): Promise<void> {
    const createAccountLink = this.page.getByRole('link', { name: /cr.*er un compte/i });
    await expect(createAccountLink).toBeVisible();
    await createAccountLink.click();
  }
}
