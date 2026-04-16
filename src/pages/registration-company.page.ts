import { expect, type Page } from '@playwright/test';
import type { FrenchCompanyProfile } from '../data/factories/company.factory';

export type RegistrationCompanyData = {
  company: FrenchCompanyProfile;
  activityStartDate: string;
  apeCode?: string;
  apeOptionLabel?: string;
  filePath: string;
  expectedFileName: string;
};
export class RegistrationCompanyPage {


  // Initializes this class with the active Playwright page instance.
  constructor(private readonly page: Page) {}

  // Runs the 'fillCommercialIdentity' workflow.
  async fillCommercialIdentity(company: FrenchCompanyProfile): Promise<void> {
    await this.page
      .getByRole('textbox', { name: /D.*nomination commerciale/i })
      .fill(company.denominationCommerciale);
    await this.page
      .getByRole('textbox', { name: /Enseigne commerciale/i })
      .fill(company.enseigneCommerciale);
  }

  // Runs the 'fillActivityStartDate' workflow.
  async fillActivityStartDate(activityStartDate: string): Promise<void> {
    await this.page
      .getByRole('textbox', { name: /Date de d.*but d'activit.*/i })
      .fill(activityStartDate);
  }

  // Runs the 'selectApeCode' workflow.
  async selectApeCode(apeCode?: string, apeOptionLabel?: string): Promise<string> {
    const apeInput = this.page.getByRole('textbox', { name: 'Code APE *' });
    await apeInput.click();

    if (apeOptionLabel) {
      if (apeCode) {
        await apeInput.fill(apeCode);
      }
      const scopedListbox = this.page.locator('[role="listbox"]:visible').last();
      await scopedListbox.getByText(apeOptionLabel, { exact: true }).click();
      await expect(apeInput).toHaveValue(apeOptionLabel);
      return apeOptionLabel;
    }

    // Runtime discovery: trigger suggestions and pick a valid option.
    const query = apeCode ?? 'A';
    await apeInput.fill(query);

    const listbox = this.page.locator('[role="listbox"]:visible').last();
    await expect(listbox).toBeVisible({ timeout: 10000 });

    const listText = await listbox.innerText();
    const options = listText
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean);

    if (options.length === 0) {
      throw new Error('No APE options available to select.');
    }

    const randomIndex = Math.floor(Math.random() * Math.min(options.length, 30));
    const selectedLabel = options[randomIndex];
    await listbox.getByText(selectedLabel, { exact: true }).first().click();
    await expect(apeInput).toHaveValue(selectedLabel);
    return selectedLabel;
  }

  // Runs the 'uploadRequiredDocuments' workflow.
  async uploadRequiredDocuments(filePath: string, expectedFileName: string): Promise<void> {
    const fileInputs = this.page.locator('input[type="file"]');
    await expect(fileInputs).toHaveCount(3);

    for (let index = 0; index < 3; index++) {
      await fileInputs.nth(index).setInputFiles(filePath);
      await expect(this.page.getByText(expectedFileName).nth(index)).toBeVisible();
    }
  }

  // Runs the 'completeCompanyStep' workflow.
  async completeCompanyStep(data: RegistrationCompanyData): Promise<void> {
    await this.fillCommercialIdentity(data.company);
    await this.fillActivityStartDate(data.activityStartDate);
    await this.selectApeCode(data.apeCode, data.apeOptionLabel);
    await this.uploadRequiredDocuments(data.filePath, data.expectedFileName);
  }

  // Runs the 'clickNext' workflow.
  async clickNext(): Promise<void> {
    const nextButton = this.page.getByRole('button', { name: 'Suivant' });
    const contactStepMarker = this.page.getByRole('combobox', { name: 'Salutation' });

    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(nextButton).toBeVisible();
      await expect(nextButton).toBeEnabled();
      await nextButton.scrollIntoViewIfNeeded();
      await nextButton.click();

      const movedToContactStep = await contactStepMarker.isVisible({ timeout: 8000 }).catch(() => false);
      if (movedToContactStep) return;

      await this.page.keyboard.press('Tab').catch(() => {});
    }

    throw new Error('Unable to proceed from Company step after clicking "Suivant".');
  }
}


