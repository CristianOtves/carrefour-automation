import { expect, type Locator, type Page } from '@playwright/test';
import { deterministicIndex, escapeRegex } from '../utils/random.util';

export type RegistrationAccountData = {
  siret: string;
  streetNumber: string;
  streetType?: string;
  streetName: string;
  postalCode: string;
  city?: string;
  preferredStore?: string;
  postalCitySuggestion: RegExp;
};

export class RegistrationAccountPage {
  constructor(private readonly page: Page) {}

  // Completes account step fields and stabilizes country/store selection.
  async fillAccountDetails(data: RegistrationAccountData): Promise<void> {
    await this.page.getByRole('textbox', { name: /SIRET/i }).fill(data.siret);
    await this.page.getByRole('textbox', { name: /Num.*voie/i }).fill(data.streetNumber);

    await this.selectStreetType(data.streetType);

    await this.page.getByRole('textbox', { name: /Nom de la voie/i }).fill(data.streetName);
    await this.page.getByRole('textbox', { name: /Code Postal/i }).fill(data.postalCode);

    await this.page.getByText(data.postalCitySuggestion).first().click();
    await this.ensureCountry('FRANCE');
    await this.selectNomMagasin(data.preferredStore ?? data.city);
  }

  // Selects a street type deterministically when preferredOption is not provided.
  async selectStreetType(preferredOption?: string): Promise<string> {
    const streetTypeInput = this.page.getByRole('textbox', { name: /Type de voie/i });
    await streetTypeInput.click();
    const streetTypeList = this.page.getByRole('listbox').first();
    await expect(streetTypeList).toBeVisible({ timeout: 10000 });

    if (preferredOption) {
      await streetTypeList.getByText(preferredOption, { exact: true }).click();
      await expect(streetTypeInput).toHaveValue(preferredOption);
      return preferredOption;
    }

    const listText = await streetTypeList.innerText();
    const labels = listText
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean)
      .filter((item) => !/type de voie/i.test(item));

    if (labels.length === 0) {
      throw new Error('No street type options available to select.');
    }

    const selectedOption = labels[deterministicIndex(labels.length, 'registration-account-street-type')];
    await streetTypeList.getByText(selectedOption, { exact: true }).click();
    await expect(streetTypeInput).toHaveValue(selectedOption);
    return selectedOption;
  }

  // Selects legal form with deterministic fallback and avoids known association-only trap values.
  async selectLegalForm(preferredOption?: string): Promise<string> {
    const legalForm = this.page.getByRole('combobox', { name: /Forme juridique/i });
    await legalForm.click();

    if (preferredOption) {
      await this.page.getByRole('option', { name: preferredOption, exact: true }).click();
      await expect(legalForm).toContainText(preferredOption);
      return preferredOption;
    }

    const options = this.page.getByRole('option');
    const optionCount = await options.count();
    const labels: string[] = [];

    for (let index = 0; index < optionCount; index++) {
      const text = (await options.nth(index).innerText()).trim();
      if (!text) continue;
      if (/forme juridique/i.test(text)) continue;
      labels.push(text);
    }

    if (labels.length === 0) {
      throw new Error('No legal form options available to select.');
    }

    const associationPattern = /association|associative|loi\s*1901|n[°o]\s*d['’]?\s*association/i;
    const safeLabels = labels.filter((label) => !associationPattern.test(label));
    const candidatePool = safeLabels.length > 0 ? safeLabels : labels;

    const selectedOption = candidatePool[deterministicIndex(candidatePool.length, 'registration-account-legal-form')];
    await this.page.getByRole('option', { name: selectedOption, exact: true }).click();
    await expect(legalForm).toContainText(selectedOption);
    return selectedOption;
  }

  // Advances to the next registration step once the CTA is visible.
  async clickNext(): Promise<void> {
    const nextButton = this.page.getByRole('button', { name: 'Suivant' });
    await expect(nextButton).toBeVisible();
    await nextButton.click();
  }

  // Retries country selection because Salesforce validation can remain stale after initial selection.
  async ensureCountry(country: string): Promise<void> {
    const countryCombobox = this.page.getByRole('combobox', { name: /Pays/i });
    const countryError = this.page.getByText(/Veuillez modifier le pays/i).first();

    for (let attempt = 0; attempt < 3; attempt++) {
      const hasCountryError = await countryError.isVisible().catch(() => false);
      const forceToggle = attempt > 0 || hasCountryError;

      if (forceToggle) {
        const options = await this.openCountryListAndReadOptions();
        const alternateCountry = options.find((value) => value.toUpperCase() !== country.toUpperCase());

        if (alternateCountry) {
          await this.selectCountryFromVisibleList(alternateCountry);
          await this.page.keyboard.press('Tab');
        }
      }

      await this.openCountryListAndReadOptions();
      await this.selectCountryFromVisibleList(country);
      await this.page.keyboard.press('Tab');
      await expect(countryCombobox).toContainText(country);

      const stillInvalid = await countryError.isVisible().catch(() => false);
      if (!stillInvalid) return;
    }

    await expect(countryError).toBeHidden({ timeout: 10000 });
  }

  // Chooses a store, preferring options that include expectedCity if provided.
  async selectNomMagasin(expectedCity?: string): Promise<string> {
    const nomMagasin = this.page.getByRole('combobox', { name: /Nom Magasin/i });
    await nomMagasin.click();

    let listbox = this.page.locator('[role="listbox"]:visible').last();
    await expect(listbox).toBeVisible({ timeout: 10000 });

    let values = await this.readListValues(listbox);
    if (values.length === 0) {
      throw new Error('No Nom Magasin options available to select.');
    }

    let selected: string | undefined = values[0];
    if (expectedCity) {
      selected = values.find((item) => item.toUpperCase().includes(expectedCity.toUpperCase()));

      if (!selected) {
        await nomMagasin.fill(expectedCity).catch(async () => {
          await nomMagasin.click();
          await this.page.keyboard.press('Control+A').catch(() => undefined);
          await this.page.keyboard.type(expectedCity);
        });

        listbox = this.page.locator('[role="listbox"]:visible').last();
        await expect(listbox).toBeVisible({ timeout: 10000 });
        values = await this.readListValues(listbox);
        selected = values.find((item) => item.toUpperCase().includes(expectedCity.toUpperCase()));
      }

      if (!selected) {
        throw new Error(
          `Preferred store "${expectedCity}" was not available in Nom Magasin options. Visible options: ${values.join(', ')}`
        );
      }
    }

    await listbox.getByText(selected, { exact: true }).first().click();

    await expect(nomMagasin).toContainText(new RegExp(escapeRegex(selected), 'i'));
    return selected;
  }

  // Reads all unique visible list labels across Salesforce option/listitem render variants.
  private async readListValues(listbox: Locator): Promise<string[]> {
    const optionTexts = await listbox.getByRole('option').allInnerTexts();
    const listItemTexts = await listbox.locator('[role="listitem"]').allInnerTexts();
    const raw = [...optionTexts, ...listItemTexts];
    return Array.from(new Set(raw.map((item) => item.trim()).filter(Boolean)));
  }

  // Opens country listbox and returns the visible option labels for downstream selection.
  private async openCountryListAndReadOptions(): Promise<string[]> {
    const countryCombobox = this.page.getByRole('combobox', { name: /Pays/i });
    await countryCombobox.click();

    const listbox = this.page.locator('[role="listbox"]:visible').last();
    await expect(listbox).toBeVisible({ timeout: 10000 });
    return this.readListValues(listbox);
  }

  // Selects a country with role-based option first, then exact text fallback.
  private async selectCountryFromVisibleList(country: string): Promise<void> {
    const listbox = this.page.locator('[role="listbox"]:visible').last();
    await expect(listbox).toBeVisible({ timeout: 10000 });

    const optionByRole = listbox.getByRole('option', { name: country, exact: true });
    if ((await optionByRole.count()) > 0) {
      await optionByRole.first().click();
      return;
    }

    const optionByText = listbox.getByText(country, { exact: true }).first();
    await expect(optionByText).toBeVisible({ timeout: 5000 });
    await optionByText.click();
  }
}
