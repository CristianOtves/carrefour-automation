import { expect, type Locator, type Page } from '@playwright/test';

export type RegistrationAccountData = {
  siret: string;
  streetNumber: string;
  streetType?: string;
  streetName: string;
  postalCode: string;
  city?: string;
  postalCitySuggestion: RegExp;
};
export class RegistrationAccountPage {
  // Initializes this object with required page/context dependencies.
  constructor(private readonly page: Page) {}
  // Performs fill account details as part of the workflow.
  async fillAccountDetails(data: RegistrationAccountData): Promise<void> {
    await this.page.getByRole('textbox', { name: /SIRET/i }).fill(data.siret);
    await this.page.getByRole('textbox', { name: /Num.*voie/i }).fill(data.streetNumber);

    await this.selectStreetType(data.streetType);

    await this.page.getByRole('textbox', { name: /Nom de la voie/i }).fill(data.streetName);
    await this.page.getByRole('textbox', { name: /Code Postal/i }).fill(data.postalCode);

    await this.page.getByText(data.postalCitySuggestion).first().click();
    await this.ensureCountry('FRANCE');
    await this.selectNomMagasin(data.city);
  }
  // Performs select street type as part of the workflow.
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

    const selectedOption = labels[Math.floor(Math.random() * labels.length)];
    await streetTypeList.getByText(selectedOption, { exact: true }).click();
    await expect(streetTypeInput).toHaveValue(selectedOption);
    return selectedOption;
  }
  // Performs select legal form as part of the workflow.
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

    // Keep this one protection to avoid the known mandatory-field trap.
    const associationPattern = /association|associative|loi\s*1901|n[°o]\s*d['’]?\s*association/i;
    const safeLabels = labels.filter((label) => !associationPattern.test(label));
    const candidatePool = safeLabels.length > 0 ? safeLabels : labels;

    const selectedOption = candidatePool[Math.floor(Math.random() * candidatePool.length)];
    await this.page.getByRole('option', { name: selectedOption, exact: true }).click();
    await expect(legalForm).toContainText(selectedOption);
    return selectedOption;
  }
  // Performs click next as part of the workflow.
  async clickNext(): Promise<void> {
    const nextButton = this.page.getByRole('button', { name: 'Suivant' });
    await expect(nextButton).toBeVisible();
    await nextButton.click();
  }
  // Performs ensure country as part of the workflow.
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
  // Performs select nom magasin as part of the workflow.
  async selectNomMagasin(expectedCity?: string): Promise<string> {
    const nomMagasin = this.page.getByRole('combobox', { name: /Nom Magasin/i });
    await nomMagasin.click();

    const listbox = this.page.getByRole('listbox').last();
    await expect(listbox).toBeVisible({ timeout: 10000 });

    const values = await this.readListValues(listbox);
    if (values.length === 0) {
      throw new Error('No Nom Magasin options available to select.');
    }

    let selected = values[0];
    if (expectedCity) {
      const cityMatch = values.find((item) => item.toUpperCase().includes(expectedCity.toUpperCase()));
      if (cityMatch) selected = cityMatch;
    }

    await listbox.getByText(selected, { exact: true }).first().click();

    await expect(nomMagasin).not.toContainText(/Nom Magasin/i);
    return selected;
  }
  // Retrieves read list values from the current context.
  private async readListValues(listbox: Locator): Promise<string[]> {
    const optionTexts = await listbox.getByRole('option').allInnerTexts();
    const listItemTexts = await listbox.locator('[role="listitem"]').allInnerTexts();
    const raw = [...optionTexts, ...listItemTexts];
    return Array.from(new Set(raw.map((item) => item.trim()).filter(Boolean)));
  }
  // Performs open country list and read options as part of the workflow.
  private async openCountryListAndReadOptions(): Promise<string[]> {
    const countryCombobox = this.page.getByRole('combobox', { name: /Pays/i });
    await countryCombobox.click();

    const listbox = this.page.locator('[role="listbox"]:visible').last();
    await expect(listbox).toBeVisible({ timeout: 10000 });
    return this.readListValues(listbox);
  }
  // Performs select country from visible list as part of the workflow.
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



