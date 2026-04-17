import { expect, type Page } from '@playwright/test';
import { dismissCookies as dismissCookiesBanner } from '../utils/cookie-banner.util';

export class HomePage {
  // Initializes this object with required page/context dependencies.
  constructor(private readonly page: Page) {}
  // Performs goto as part of the workflow.
  async goto(): Promise<void> {
    await this.page.goto('/promocash/');
  }
  // Handles dismiss cookies for the current workflow.
  async dismissCookies(timeout = 8000): Promise<void> {
    await dismissCookiesBanner(this.page, timeout);
  }
  // Performs open sign in as part of the workflow.
  async openSignIn(): Promise<void> {
    const signInLink = this.page.locator('a').filter({ hasText: 'Se connecter' });
    await expect(signInLink).toBeVisible();
    await signInLink.click();
  }
}

