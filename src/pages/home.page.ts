import { expect, type Page } from '@playwright/test';
import { dismissCookies as dismissCookiesBanner } from '../utils/cookie-banner.util';

export class HomePage {
  constructor(private readonly page: Page) {}
  async goto(): Promise<void> {
    await this.page.goto('/promocash/');
  }
  async dismissCookies(timeout = 8000): Promise<void> {
    await dismissCookiesBanner(this.page, timeout);
  }
  async openSignIn(): Promise<void> {
    const signInLink = this.page.locator('a').filter({ hasText: 'Se connecter' });
    await expect(signInLink).toBeVisible();
    await signInLink.click();
  }
}

