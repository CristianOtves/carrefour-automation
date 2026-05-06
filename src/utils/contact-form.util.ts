import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { dismissCookies as dismissCookiesBanner } from './cookie-banner.util';
import { controlledRandom, escapeRegex } from './random.util';

export type ContactRequestInput = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  store: string;
  subject: string;
  message: string;
};

export const CONTACT_STORE_POOL_DEFAULT = ['BOULOGNE', 'ROMANS', 'SENS'] as const;
// Performs fill contact support form as part of the workflow.
export async function fillContactSupportForm(page: Page, input: ContactRequestInput): Promise<void> {
  await page.getByRole('textbox', { name: /Nom/i }).first().fill(input.firstName);
  await page.getByRole('textbox', { name: /Pr.*nom/i }).first().fill(input.lastName);
  await page.getByRole('textbox', { name: /Adresse e-mail/i }).first().fill(input.email);
  await page.getByRole('textbox', { name: /T.*l.*phone/i }).first().fill(input.phone);
  await selectStoreFromCombobox(page, input.store);
  await page.getByRole('textbox', { name: /Sujet/i }).first().fill(input.subject);
  await page.getByRole('textbox', { name: /Votre message/i }).first().fill(input.message);
}
// Performs open sign in from home as part of the workflow.
export async function openSignInFromHome(page: Page): Promise<Page> {
  const signInCandidates = [
    page.getByRole('link', { name: /Se connecter/i }).first(),
    page.locator('a[href*="/promocash/login"]').first(),
    page.getByText(/Se connecter/i).first(),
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

// Navigates from public home to contact-support page.
export async function openContactSupportFromHome(page: Page): Promise<Page> {
  await page.goto('/promocash/', { waitUntil: 'domcontentloaded' });
  await dismissCookies(page);
  const loginPage = await openSignInFromHome(page);
  await dismissCookies(loginPage);

  const contactStoreLink = loginPage.getByRole('link', { name: /Contacter votre magasin/i }).first();
  await contactStoreLink.scrollIntoViewIfNeeded();
  await contactStoreLink.click();

  const supportPage = await waitForPageByUrl(page.context(), /\/promocash\/contactsupport/i, 30000);
  await dismissCookies(supportPage);
  return supportPage;
}

// Submits contact-support request and verifies success confirmation.
export async function submitContactSupportAndAssertSuccess(
  page: Page,
  input: ContactRequestInput,
  store: string
): Promise<void> {
  await fillContactSupportForm(page, input);
  await page.getByRole('button', { name: /Envoyer ma demande/i }).click();
  await expect(
    page.getByText(new RegExp(`Votre message a .* envoy.*${escapeRegex(store)}.*recontact`, 'i')).first()
  ).toBeVisible({ timeout: 30000 });
}
// Waits for wait for page by url to reach a stable state.
export async function waitForPageByUrl(context: BrowserContext, urlPattern: RegExp, timeoutMs: number): Promise<Page> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = context.pages().find((p) => !p.isClosed() && urlPattern.test(p.url()));
    if (match) {
      try {
        await match.bringToFront();
      } catch (error) {
        console.warn(`waitForPageByUrl: unable to bring page to front (${match.url()}): ${String(error)}`);
      }
      try {
        await match.waitForLoadState('domcontentloaded');
      } catch (error) {
        console.warn(`waitForPageByUrl: load state wait failed (${match.url()}): ${String(error)}`);
      }
      return match;
    }
    try {
      await context.waitForEvent('page', { timeout: 1000 });
    } catch (error) {
      const message = String(error);
      const isTimeout = /Timeout/i.test(message);
      if (!isTimeout) {
        console.warn(`waitForPageByUrl: page event wait failed before deadline: ${message}`);
      }
    }
  }
  const openUrls = context
    .pages()
    .filter((p) => !p.isClosed())
    .map((p) => p.url())
    .slice(0, 10);
  throw new Error(
    `No open page found for URL pattern: ${urlPattern} within ${timeoutMs}ms. Open pages at timeout: ${openUrls.join(' | ')}`
  );
}
// Handles dismiss cookies for the current workflow.
export async function dismissCookies(page: Page): Promise<void> {
  await dismissCookiesBanner(page, 6000);
}
// Builds or transforms data for build contact request input.
export function buildContactRequestInput(store: string, seed?: string): ContactRequestInput {
  const firstNames = ['Shrirang', 'Julien', 'Thomas', 'Lucas', 'Pierre'];
  const lastNames = ['Patherwalkar', 'Dubois', 'Morel', 'Lambert', 'Roux'];
  const random = seed ? createSeededRandom(`contact-request:${seed}`) : () => controlledRandom('contact-request');
  const pick = <T,>(items: T[]): T => items[Math.floor(random() * items.length)];
  const firstName = pick(firstNames);
  const lastName = pick(lastNames);
  const runId = seed ? stableNumericToken(seed) : `${Date.now()}${Math.floor(random() * 1000)}`;

  return {
    firstName,
    lastName,
    email: `shrirang.patherwalkar+contact-${runId}@osf.digital`,
    phone: `9${String(Math.floor(random() * 1_000_000_000)).padStart(9, '0')}`,
    store,
    subject: `TestSubject${runId.slice(-6)}`,
    message: `Test message for store contact request ${runId}. Please ignore.`,
  };
}
// Retrieves pick random store from the current context.
export function pickRandomStore(stores: string[], seed?: string): string {
  if (stores.length === 0) {
    throw new Error('At least one store is required to pick a random store.');
  }
  const random = seed ? createSeededRandom(`contact-store:${seed}`) : () => controlledRandom('contact-store');
  return stores[Math.floor(random() * stores.length)];
}
// Performs select store from combobox as part of the workflow.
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
// Performs type human like and ensure value as part of the workflow.
async function typeHumanLikeAndEnsureValue(input: Locator, value: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await input.fill('');
    await input.pressSequentially(value, { delay: attempt === 0 ? 120 : 170 });
    const currentValue = (await input.inputValue()).trim().toUpperCase();
    if (currentValue === value.toUpperCase()) return;
  }

  throw new Error(`Failed to type full store value. Expected "${value}".`);
}
function createSeededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }

  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Handles stable numeric token for the current workflow.
function stableNumericToken(seed: string): string {
  let value = 0;
  for (let i = 0; i < seed.length; i++) {
    value = (value * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return String(value).padStart(10, '0');
}

