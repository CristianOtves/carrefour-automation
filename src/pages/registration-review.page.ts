import { expect, type Page } from '@playwright/test';
import type { Locator } from '@playwright/test';
export class RegistrationReviewPage {


  // Initializes this class with the active Playwright page instance.
  constructor(private readonly page: Page) {}

  // Runs the 'setNoMarketingConsent' workflow.
  async setNoMarketingConsent(): Promise<void> {
    const marketingConsent = this.page.getByRole('checkbox', {
      name: /autorise pas Promocash/i,
    });
    await this.ensureChecked(marketingConsent, /Je n'autorise pas Promocash/i);
  }

  // Runs the 'acceptTermsAndSubmit' workflow.
  async acceptTermsAndSubmit(): Promise<void> {
    // Move focus away from email to avoid tooltip/overlay interference.
    await this.page.keyboard.press('Tab');

    const terms = this.page.getByRole('checkbox', {
      name: /accepte les conditions g.*n.*rales de vente/i,
    });
    await this.ensureChecked(terms, /J'ai lu et j'accepte les conditions/i);

    const finishButton = this.page.getByRole('button', { name: 'Terminer' });
    await expect(finishButton).toBeEnabled({ timeout: 15000 });
    await finishButton.click();

    const loading = this.page.getByText(/Loading/i);
    await loading.waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});
  }

  // Runs the 'expectSubmitBlockedWhenTermsUnchecked' workflow.
  async expectSubmitBlockedWhenTermsUnchecked(): Promise<void> {
    const terms = this.page.getByRole('checkbox', {
      name: /accepte les conditions g.*n.*rales de vente/i,
    });
    await expect(terms).not.toBeChecked();

    const finishButton = this.page.getByRole('button', { name: 'Terminer' });
    await expect(finishButton).toBeEnabled();
    await finishButton.click();

    const termsValidation = this.page
      .locator('.slds-form-element__help')
      .filter({ hasText: /Vous devez lire et accepter les conditions générales de vente/i })
      .first();
    await expect(termsValidation).toBeVisible({ timeout: 10000 });

    await expect(this.page.getByRole('button', { name: 'Accueil' })).toHaveCount(0);
  }

  // Runs the 'verifySuccessAndReturnHome' workflow.
  async verifySuccessAndReturnHome(): Promise<void> {
    const successMessage = this.page.getByText(
      /Votre compte a bien|Votre demande de création de compte a été transférée/i
    );
    await expect(successMessage).toBeVisible({ timeout: 30000 });

    const homeButton = this.page.getByRole('button', { name: 'Accueil' });
    await expect(homeButton).toBeVisible({ timeout: 30000 });
    await homeButton.click();
  }

  // Runs the 'ensureChecked' workflow.
  private async ensureChecked(checkbox: Locator, labelText: RegExp): Promise<void> {
    if (await checkbox.isChecked().catch(() => false)) return;

    await checkbox.scrollIntoViewIfNeeded();
    await checkbox.check({ force: true }).catch(() => {});
    if (await checkbox.isChecked().catch(() => false)) return;

    // LWC/Salesforce fallback: click user-visible label text.
    await this.page.getByText(labelText).first().click({ force: true }).catch(() => {});
    if (await checkbox.isChecked().catch(() => false)) return;

    // Final fallback: keyboard interaction on focused checkbox.
    await checkbox.focus().catch(() => {});
    await this.page.keyboard.press('Space');

    await expect(checkbox).toBeChecked({ timeout: 10000 });
  }
}


