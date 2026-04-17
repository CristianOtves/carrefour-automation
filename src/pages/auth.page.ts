import { expect, type Page } from '@playwright/test';
import { dismissCookies as dismissCookiesBanner } from '../utils/cookie-banner.util';

export class AuthPage {
  constructor(private readonly page: Page) {}
  async dismissCookies(timeout = 8000): Promise<void> {
    await dismissCookiesBanner(this.page, timeout);
  }
  async openCreateAccount(): Promise<void> {
    const createAccountLink = this.page.getByRole('link', { name: /cr.*er un compte/i });
    await expect(createAccountLink).toBeVisible();
    await createAccountLink.click();
  }
}

