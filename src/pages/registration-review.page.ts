import { expect, type Page } from '@playwright/test';
import type { Locator } from '@playwright/test';

export class RegistrationReviewPage {
  // Initializes this object with required page/context dependencies.
  constructor(private readonly page: Page) {}
  // Handles set no marketing consent for the current workflow.
  async setNoMarketingConsent(): Promise<void> {
    const marketingConsent = this.page.getByRole('checkbox', {
      name: /autorise pas Promocash/i,
    });
    await this.ensureChecked(marketingConsent, /Je n'autorise pas Promocash/i);
  }
  // Handles accept terms and submit for the current workflow.
  async acceptTermsAndSubmit(): Promise<void> {
    await this.submitRegistrationWithAcceptedTerms();
  }
  // Accepts required terms and submits the final registration step.
  async submitRegistrationWithAcceptedTerms(): Promise<void> {
    // Move focus away from email to avoid tooltip/overlay interference.
    await this.page.keyboard.press('Tab');

    const terms = this.page.getByRole('checkbox', {
      name: /accepte les conditions g.*n.*rales de vente/i,
    });
    await this.ensureChecked(terms, /J'ai lu et j'accepte les conditions/i);

    const finishButton = this.page.getByRole('button', { name: 'Terminer' });
    await expect(finishButton).toBeEnabled({ timeout: 15000 });
    await finishButton.click();
  }
  // Handles expect submit blocked when terms unchecked for the current workflow.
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
      .filter({ hasText: /Vous devez lire et accepter les conditions g(?:\u00E9|e)n(?:\u00E9|e)rales de vente/i })
      .first();
    await expect(termsValidation).toBeVisible({ timeout: 10000 });

    await expect(this.page.getByRole('button', { name: 'Accueil' })).toHaveCount(0);
  }
  // Performs verify success and return home as part of the workflow.
  async verifySuccessAndReturnHome(): Promise<void> {
    await this.assertSuccessAndReturnHome();
  }
  // Asserts registration success and returns to home via the success CTA.
  async assertSuccessAndReturnHome(): Promise<void> {
    const homeButton = this.page.getByRole('button', { name: 'Accueil' });
    const successMessage = this.page.getByText(
      /Votre compte a bien|Votre demande de cr(?:\u00E9|e)ation de compte a (?:\u00E9|e)t(?:\u00E9|e) transf(?:\u00E9|e)r(?:\u00E9|e)e/i
    );
    const duplicateAccountMessage = this.page.getByText(
      /Ce compte est d(?:\u00E9|e)j(?:\u00E0|a) existant|Mot de passe oubli(?:\u00E9|e)|page de connexion/i
    );
    const submissionErrorMessage = this.page.getByText(
      /Erreur lors de la cr(?:\u00E9|e)ation de votre compte, contacter un administrateur\./i
    );

    await expect
      .poll(
        async () => {
          if (await duplicateAccountMessage.isVisible().catch(() => false)) {
            const url = this.page.url();
            throw new Error(
              `Registration blocked in UI: account already exists ("Ce compte est deja existant..."). URL: ${url}`
            );
          }
          if (await submissionErrorMessage.isVisible().catch(() => false)) {
            const url = this.page.url();
            throw new Error(
              `Registration backend error in UI: "Erreur lors de la creation de votre compte...". URL: ${url}`
            );
          }
          if (await homeButton.isVisible().catch(() => false)) return true;
          return await successMessage.isVisible().catch(() => false);
        },
        {
          timeout: 120000,
          intervals: [500, 1000, 2000, 3000, 5000],
          message: 'Waiting for registration success confirmation message.',
        }
      )
      .toBe(true);

    await expect(homeButton).toBeVisible({ timeout: 30000 });
    await homeButton.click();
  }
  // Performs ensure checked as part of the workflow.
  private async ensureChecked(checkbox: Locator, labelText: RegExp): Promise<void> {
    if (await checkbox.isChecked().catch(() => false)) return;

    await checkbox.scrollIntoViewIfNeeded();
    const warnings: string[] = [];

    try {
      await checkbox.check({ force: true });
    } catch (error) {
      warnings.push(`checkbox.check(force) failed: ${String(error)}`);
    }
    if (await checkbox.isChecked().catch(() => false)) return;

    // LWC/Salesforce fallback: click user-visible label text.
    const label = this.page.getByText(labelText).first();
    if (await label.isVisible().catch(() => false)) {
      try {
        await label.click({ force: true });
      } catch (error) {
        warnings.push(`label click failed: ${String(error)}`);
      }
    } else {
      warnings.push(`label not visible for pattern: ${labelText}`);
    }
    if (await checkbox.isChecked().catch(() => false)) return;

    // Final fallback: keyboard interaction on focused checkbox.
    try {
      await checkbox.focus();
      await this.page.keyboard.press('Space');
    } catch (error) {
      warnings.push(`keyboard fallback failed: ${String(error)}`);
    }

    await expect(checkbox).toBeChecked({ timeout: 10000 });
    if (warnings.length > 0) {
      console.warn(`ensureChecked recovered after fallback(s): ${warnings.join(' | ')}`);
    }
  }
}

