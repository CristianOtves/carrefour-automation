import { expect, type Page } from '@playwright/test';
import { deterministicIndex } from '../utils/random.util';

export type RegistrationContactData = {
  salutation: 'M' | 'MME';
  firstName: string;
  lastName: string;
  landline: string;
  mobile: string;
  role?: string;
  email: string;
};
export class RegistrationContactPage {
  // Initializes this object with required page/context dependencies.
  constructor(private readonly page: Page) {}
  // Performs select salutation as part of the workflow.
  async selectSalutation(salutation: 'M' | 'MME'): Promise<void> {
    const salutationInput = this.page.getByRole('combobox', { name: 'Salutation' });
    await salutationInput.click();
    await this.page.getByRole('option', { name: salutation, exact: true }).click();
    await expect(salutationInput).toHaveText(salutation);
  }
  // Performs fill name as part of the workflow.
  async fillName(firstName: string, lastName: string): Promise<void> {
    const firstNameInput = this.page.getByRole('textbox', { name: /^Pr.*nom$/ });
    await firstNameInput.fill(firstName);

    const lastNameInput = this.page.getByRole('textbox', { name: /^Nom$/ });
    await lastNameInput.fill(lastName);
  }
  // Performs fill phones as part of the workflow.
  async fillPhones(landline: string, mobile: string): Promise<void> {
    await this.page.getByRole('textbox', { name: /T.*l.*phone fixe/i }).fill(landline);

    const mobileInput = this.page.getByRole('textbox', { name: /T.*l.*phone portable/i });
    await mobileInput.fill(mobile);
    await expect(mobileInput).toHaveValue(mobile);
  }
  // Performs select role as part of the workflow.
  async selectRole(role?: string): Promise<string> {
    const roleSection = this.page.getByRole('group', { name: /obligatoire.*le/i });
    await expect(roleSection).toBeVisible();

    const available = roleSection.getByRole('listbox', { name: 'Disponible' });
    const selected = roleSection.getByRole('listbox', { name: /S.*lectionn.*/i });
    const moveToSelected = roleSection.getByRole('button', {
      name: /D.*placez la s.*lection vers S.*lectionn.*/i,
    });

    let chosenRole = role ?? '';

    if (role) {
      const requestedRoleOption = available.getByRole('option', { name: role, exact: true });
      if ((await requestedRoleOption.count()) > 0) {
        await requestedRoleOption.first().click();
      } else {
        const fallback = available.getByRole('option', { name: /G.rant/i }).first();
        chosenRole = (await fallback.innerText()).trim();
        await fallback.click();
      }
    } else {
      const options = available.getByRole('option');
      const count = await options.count();
      if (count === 0) throw new Error('No role options available in Disponible list.');

      const selectedIndex = deterministicIndex(count, 'registration-contact-role');
      const selectedOption = options.nth(selectedIndex);
      chosenRole = (await selectedOption.innerText()).trim();
      await selectedOption.click();
    }

    await expect(moveToSelected).toBeEnabled();
    await moveToSelected.click();
    await expect(selected.getByRole('option', { name: chosenRole, exact: true })).toBeVisible();
    return chosenRole;
  }
  // Performs fill email as part of the workflow.
  async fillEmail(email: string): Promise<void> {
    await this.page.getByRole('textbox', { name: /Email de connexion/i }).fill(email);
  }
  // Handles complete contact step for the current workflow.
  async completeContactStep(data: RegistrationContactData): Promise<void> {
    await this.fillContactStep(data);
  }
  // Fills all Contact step fields without advancing to the next step.
  async fillContactStep(data: RegistrationContactData): Promise<void> {
    await this.selectSalutation(data.salutation);
    await this.fillName(data.firstName, data.lastName);
    await this.fillPhones(data.landline, data.mobile);
    await this.selectRole(data.role);
    await this.fillEmail(data.email);
  }
}



