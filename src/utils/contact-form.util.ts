import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';

export type ContactRequestInput = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  store: string;
  subject: string;
  message: string;
};

// Runs the 'fillContactSupportForm' workflow.
export async function fillContactSupportForm(page: Page, input: ContactRequestInput): Promise<void> {
  await page.getByRole('textbox', { name: /Nom/i }).first().fill(input.firstName);
  await page.getByRole('textbox', { name: /Pr.*nom/i }).first().fill(input.lastName);
  await page.getByRole('textbox', { name: /Adresse e-mail/i }).first().fill(input.email);
  await page.getByRole('textbox', { name: /T.*l.*phone/i }).first().fill(input.phone);
  await selectStoreFromCombobox(page, input.store);
  await page.getByRole('textbox', { name: /Sujet/i }).first().fill(input.subject);
  await page.getByRole('textbox', { name: /Votre message/i }).first().fill(input.message);
}

// Runs the 'openSignInFromHome' workflow.
export async function openSignInFromHome(page: Page): Promise<Page> {
  const signInCandidates = [
    page.getByRole('link', { name: /Se connecter/i }).first(),
    page.locator('a[href*="/promocash/login"]').first(),
    page.locator('a').filter({ hasText: /Se connecter/i }).first(),
  ];

  for (const signInLink of signInCandidates) {
    if (!(await signInLink.isVisible().catch(() => false))) continue;
    await signInLink.click();
    try {
      return await waitForPageByUrl(page.context(), /\/promocash\/login/i, 20000);
    } catch {
      // Try next visible candidate.
    }
  }

  throw new Error('Unable to open login page from home via "Se connecter".');
}

// Runs the 'waitForPageByUrl' workflow.
export async function waitForPageByUrl(context: BrowserContext, urlPattern: RegExp, timeoutMs: number): Promise<Page> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = context.pages().find((p) => !p.isClosed() && urlPattern.test(p.url()));
    if (match) {
      await match.bringToFront().catch(() => {});
      await match.waitForLoadState('domcontentloaded').catch(() => {});
      return match;
    }
    await context.waitForEvent('page', { timeout: 1000 }).catch(() => null);
  }
  throw new Error(`No open page found for URL pattern: ${urlPattern}`);
}

// Runs the 'dismissCookies' workflow.
export async function dismissCookies(page: Page): Promise<void> {
  const cookieButton = page.getByRole('button', { name: /Accepter les cookies/i }).first();
  await cookieButton.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
  if (await cookieButton.isVisible().catch(() => false)) {
    await cookieButton.click();
    await cookieButton.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  }
}

// Returns the result of 'buildContactRequestInput'.
export function buildContactRequestInput(store: string): ContactRequestInput {
  const firstNames = ['Shrirang', 'Julien', 'Thomas', 'Lucas', 'Pierre'];
  const lastNames = ['Patherwalkar', 'Dubois', 'Morel', 'Lambert', 'Roux'];
  const pick = <T,>(items: T[]): T => items[Math.floor(Math.random() * items.length)];
  const firstName = pick(firstNames);
  const lastName = pick(lastNames);
  const seed = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  return {
    firstName,
    lastName,
    email: `shrirang.patherwalkar+contact-${seed}@osf.digital`,
    phone: `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0')}`,
    store,
    subject: `TestSubject${seed.slice(-6)}`,
    message: `Test message for store contact request ${seed}. Please ignore.`,
  };
}

// Returns the result of 'pickRandomStore'.
export function pickRandomStore(stores: string[]): string {
  return stores[Math.floor(Math.random() * stores.length)];
}

// Returns the result of 'escapeRegex'.
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Runs the 'selectStoreFromCombobox' workflow.
async function selectStoreFromCombobox(page: Page, store: string): Promise<void> {
  const comboInput = page.getByRole('textbox', { name: /\*?\s*Magasin/i }).first();
  const subjectInput = page.getByRole('textbox', { name: /Sujet/i }).first();
  const validationError = page.getByText(/Veuillez selectionner un magasin/i).first();
  const noStoreFound = page.getByText(/Aucun magasin trouv/i).first();

  await comboInput.scrollIntoViewIfNeeded();
  await expect(comboInput).toBeVisible({ timeout: 10000 });
  await comboInput.click();
  await typeHumanLikeAndEnsureValue(comboInput, store);

  const exactOption = page.getByRole('option', { name: new RegExp(`^${escapeRegex(store)}$`, 'i') }).first();
  await expect
    .poll(
      async () => {
        if (await exactOption.isVisible().catch(() => false)) return 'option';
        if (await noStoreFound.isVisible().catch(() => false)) return 'none';
        return 'pending';
      },
      { timeout: 10000 }
    )
    .toBe('option');
  await exactOption.click();

  await expect(validationError).toHaveCount(0);
  await subjectInput.click();
  await expect(subjectInput).toBeFocused();
  await expect(validationError).toHaveCount(0);
}

// Runs the 'typeHumanLikeAndEnsureValue' workflow.
async function typeHumanLikeAndEnsureValue(input: Locator, value: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await input.fill('');
    await input.pressSequentially(value, { delay: attempt === 0 ? 120 : 170 });
    const currentValue = (await input.inputValue()).trim().toUpperCase();
    if (currentValue === value.toUpperCase()) return;
  }

  throw new Error(`Failed to type full store value. Expected "${value}".`);
}
