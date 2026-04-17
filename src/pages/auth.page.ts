import { expect, type Page } from '@playwright/test';
import { dismissCookies as dismissCookiesBanner } from '../utils/cookie-banner.util';

export class AuthPage {
  // Initializes this object with required page/context dependencies.
  constructor(private readonly page: Page) {}
  // Handles dismiss cookies for the current workflow.
  async dismissCookies(timeout = 8000): Promise<void> {
    await dismissCookiesBanner(this.page, timeout);
  }
  // Performs open create account as part of the workflow.
  async openCreateAccount(): Promise<void> {
    const createAccountLink = this.page.getByRole('link', { name: /cr.*er un compte/i });
    await expect(createAccountLink).toBeVisible();
    await createAccountLink.click();
  }
}

