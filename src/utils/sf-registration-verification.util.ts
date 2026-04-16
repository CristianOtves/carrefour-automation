import { expect, type Locator, type Page } from '@playwright/test';
import { loginToSalesforceViaSoapFrontdoor } from './salesforce-soap-auth.util';

export type VerificationRow = {
  field: string;
  entered: string;
  observed: string;
  status: 'MATCH' | 'MISMATCH';
};

// Runs the 'ensureAuthenticated' workflow.
export async function ensureAuthenticated(
  page: Page,
  homeUrl: string,
  persistAuthPath?: string
): Promise<void> {
  await gotoWithAbortRecovery(page, homeUrl);

  if (!(await isOnLogin(page))) {
    if (persistAuthPath) {
      await page.context().storageState({ path: persistAuthPath });
    }
    return;
  }

  await loginToSalesforceViaSoapFrontdoor(page);
  await gotoWithAbortRecovery(page, homeUrl);

  await expect
    .poll(async () => !(await isOnLogin(page)), {
      timeout: 60000,
      intervals: [1000, 2000, 3000],
      message: 'Session check after navigating to SF home URL',
    })
    .toBeTruthy();

  if (await isOnLogin(page)) {
    throw new Error(
      'Still on Salesforce login after SOAP frontdoor login. Verify SF credentials/tokens and API login policy.'
    );
  }

  if (persistAuthPath) {
    await page.context().storageState({ path: persistAuthPath });
  }
}

// Runs the 'gotoWithAbortRecovery' workflow.
export async function gotoWithAbortRecovery(page: Page, url: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      return;
    } catch (error) {
      const message = String(error);
      const isNavigationRace = /ERR_ABORTED|interrupted by another navigation/i.test(message);
      if (!isNavigationRace) throw error;

      await page.waitForLoadState('domcontentloaded').catch(() => {});
      if (/\/lightning\//i.test(page.url())) return;
    }
  }

  throw new Error(`Navigation did not stabilize after retries for URL: ${url}`);
}

// Runs the 'closeAppLauncherIfOpen' workflow.
export async function closeAppLauncherIfOpen(page: Page): Promise<void> {
  const appLauncherDialog = page.getByRole('dialog', { name: /app launcher/i });
  if (!(await appLauncherDialog.isVisible().catch(() => false))) return;

  const closeButton = appLauncherDialog.getByRole('button', { name: /close|fermer/i }).first();
  if (await closeButton.isVisible().catch(() => false)) {
    await closeButton.click();
    return;
  }

  await page.keyboard.press('Escape');
}

// Runs the 'searchAndOpenAccount' workflow.
export async function searchAndOpenAccount(page: Page, accountName: string, siret: string): Promise<void> {
  const siretSearch = siret?.trim();
  if (!siretSearch) {
    throw new Error('SIRET is required for Salesforce verification. Registration output is missing SIRET.');
  }

  const initialDelayMs = readPositiveIntEnv('SF_SEARCH_INITIAL_DELAY_MS', 10000);
  if (initialDelayMs > 0) {
    await page.waitForTimeout(initialDelayMs);
  }

  const maxWaitMs = readPositiveIntEnv('SF_SEARCH_SYNC_TIMEOUT_MS', 300000);
  const startedAt = Date.now();
  let attempt = 0;

  while (Date.now() - startedAt < maxWaitMs) {
    attempt += 1;
    await searchFromGlobalSearch(page, siretSearch);

    const opened = await waitAndOpenAccountIfPresent(page, accountName, 12000, true);
    if (opened) return;

    await page.waitForTimeout(searchRetryDelayMs(attempt));
  }

  throw new Error(
    `Account "${accountName}" (SIRET: ${siret}) was not found via SIRET global search after waiting ${Math.round(maxWaitMs / 1000)}s.`
  );
}

// Runs the 'assertAccountDetails' workflow.
export async function assertAccountDetails(
  page: Page,
  companyName: string,
  siret: string,
  city: string,
  rows: VerificationRow[]
): Promise<void> {
  await waitForRecordToSettle(page);

  const accountHeading = page.getByRole('heading', { name: new RegExp(escapeRegex(companyName), 'i') }).first();
  const hasCompanyHeading = await verifyVisible(accountHeading, 30000);
  pushVerificationRow(rows, 'Account Name', companyName, hasCompanyHeading, hasCompanyHeading ? companyName : 'Not visible');
  if (!hasCompanyHeading) {
    throw new Error(`Account heading "${companyName}" is not visible on the record page.`);
  }

  if (siret?.trim()) {
    const siretByText = page.getByText(new RegExp(`\\b${escapeRegex(siret)}\\b`, 'i')).first();
    let hasSiret = await verifyVisible(siretByText, 15000);

    if (!hasSiret) {
      const siretInDetails = page
        .locator('div, li')
        .filter({ has: page.getByText(/^Num.*Siret$/i) })
        .getByText(new RegExp(escapeRegex(siret), 'i'))
        .first();
      hasSiret = await verifyVisible(siretInDetails, 15000);
    }

    pushVerificationRow(rows, 'SIRET', siret, hasSiret, hasSiret ? siret : 'Not visible');
    if (!hasSiret) {
      throw new Error(`SIRET "${siret}" is not visible on the account record.`);
    }
  }

  if (city?.trim()) {
    const cityExactLink = page.getByRole('link', { name: new RegExp(`^${escapeRegex(city)}$`, 'i') }).first();
    if (await verifyVisible(cityExactLink, 5000)) {
      pushVerificationRow(rows, 'City', city, true, city);
      return;
    }

    const cityText = page.getByText(new RegExp(`\\b${escapeRegex(city)}\\b`, 'i')).first();
    const hasCity = await verifyVisible(cityText, 30000);
    pushVerificationRow(rows, 'City', city, hasCity, hasCity ? city : 'Not visible');
    if (!hasCity) {
      throw new Error(`City "${city}" is not visible on the account record.`);
    }
  }
}

// Runs the 'assertAssociatedContactDetails' workflow.
export async function assertAssociatedContactDetails(
  page: Page,
  contactEmail: string,
  companyName: string,
  rows: VerificationRow[]
): Promise<void> {
  await page.waitForURL(/\/lightning\/r\/(?:Account|001)\//i, { timeout: 20000 }).catch(() => {});
  await waitForRecordToSettle(page);

  const contactCardByEmail = page
    .locator('article')
    .filter({ has: page.locator(`a[href^="mailto:${contactEmail}"]`) })
    .first();

  if (await contactCardByEmail.isVisible().catch(() => false)) {
    const emailLocator = contactCardByEmail.locator(`a[href^="mailto:${contactEmail}"]`);
    const hasEmail = await verifyVisible(emailLocator, 30000);
    pushVerificationRow(rows, 'Contact Email', contactEmail, hasEmail, hasEmail ? contactEmail : 'Not visible');
    if (!hasEmail) {
      throw new Error(`Contact email "${contactEmail}" is not visible in associated contact card.`);
    }

    const accountLink = contactCardByEmail.getByRole('link', { name: new RegExp(escapeRegex(companyName), 'i') });
    const hasAccountLink = await verifyVisible(accountLink, 30000);
    pushVerificationRow(
      rows,
      'Contact -> Account Link',
      companyName,
      hasAccountLink,
      hasAccountLink ? companyName : 'Not visible'
    );
    if (!hasAccountLink) {
      throw new Error(`Account link "${companyName}" is not visible in associated contact card.`);
    }
    return;
  }

  const relatedTab = page.getByRole('tab', { name: /related|assoc/i }).first();
  if (await relatedTab.isVisible().catch(() => false)) {
    await relatedTab.click();
  }

  const viewAllContacts = page.getByRole('link', { name: /view all.*contacts|contacts assoc/i }).first();
  if (await viewAllContacts.isVisible().catch(() => false)) {
    await viewAllContacts.click();
  }

  const emailInRelated = page.locator(`a[href^="mailto:${contactEmail}"], text=${contactEmail}`).first();
  const hasEmailInRelated = await verifyVisible(emailInRelated, 30000);
  pushVerificationRow(
    rows,
    'Contact Email',
    contactEmail,
    hasEmailInRelated,
    hasEmailInRelated ? contactEmail : 'Not visible'
  );
  if (!hasEmailInRelated) {
    throw new Error(`Contact email "${contactEmail}" is not visible in related contacts.`);
  }

  const accountNameInRelated = page.getByText(new RegExp(escapeRegex(companyName), 'i')).first();
  const hasAccountNameInRelated = await verifyVisible(accountNameInRelated, 30000);
  pushVerificationRow(
    rows,
    'Contact -> Account Link',
    companyName,
    hasAccountNameInRelated,
    hasAccountNameInRelated ? companyName : 'Not visible'
  );
  if (!hasAccountNameInRelated) {
    throw new Error(`Account name "${companyName}" is not visible in related contacts.`);
  }
}

// Returns the result of 'buildVerificationSummary'.
export function buildVerificationSummary(rows: VerificationRow[]): string {
  const header = '| Field | Entered | Observed in Salesforce | Status |\n|---|---|---|---|';
  const lines = rows.map((row) => {
    return `| ${escapeMd(row.field)} | ${escapeMd(row.entered)} | ${escapeMd(row.observed)} | ${row.status} |`;
  });
  return ['## Entered vs Verified', header, ...lines].join('\n');
}

// Returns a boolean result for 'isOnLogin'.
async function isOnLogin(page: Page): Promise<boolean> {
  const url = page.url();
  if (/my\.salesforce\.com\/\?ec=|login/i.test(url)) return true;
  return page.getByRole('textbox', { name: /username/i }).isVisible().catch(() => false);
}

// Runs the 'tryFillAndEnter' workflow.
async function tryFillAndEnter(locator: Locator, value: string): Promise<boolean> {
  try {
    if (!(await locator.isVisible({ timeout: 3000 }).catch(() => false))) return false;
    await locator.click({ timeout: 5000 });
    await locator.fill(value, { timeout: 5000 });
    await locator.press('Enter', { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

// Runs the 'searchFromGlobalSearch' workflow.
async function searchFromGlobalSearch(page: Page, value: string): Promise<void> {
  await closeAppLauncherIfOpen(page);

  const openSearch = page.getByRole('button', { name: /search|rechercher/i }).first();
  const searchDialogBeforeClick = page.getByRole('dialog', { name: /search|rechercher/i }).first();
  if (
    !(await searchDialogBeforeClick.isVisible().catch(() => false)) &&
    (await openSearch.isVisible().catch(() => false))
  ) {
    await openSearch.click();
  }

  const searchDialog = page.getByRole('dialog', { name: /search|rechercher/i }).first();
  await searchDialog.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  if (await searchDialog.isVisible().catch(() => false)) {
    const dialogCandidates = [
      searchDialog.getByRole('searchbox', { name: /search|rechercher/i }).first(),
      searchDialog.getByRole('combobox', { name: /search|rechercher/i }).first(),
      searchDialog.locator('input[placeholder*="Search"], input[placeholder*="Rechercher"]').first(),
    ];

    for (const candidate of dialogCandidates) {
      if (await tryFillAndEnter(candidate, value)) return;
    }
  }

  throw new Error('Unable to locate a usable Salesforce global search input.');
}

// Runs the 'openAccountFromResults' workflow.
async function openAccountFromResults(page: Page, accountName: string, allowAnyAccountLink = false): Promise<boolean> {
  const looseNamePattern = new RegExp(
    accountName
      .trim()
      .split(/\s+/)
      .map(escapeRegex)
      .join('.*'),
    'i'
  );
  const accountLink = page.getByRole('link', { name: looseNamePattern }).first();
  if (await accountLink.isVisible().catch(() => false)) {
    await accountLink.click();
    await page.waitForURL(/\/lightning\/r\/(?:Account|001)\//i, { timeout: 15000 }).catch(() => {});
    return true;
  }

  if (allowAnyAccountLink) {
    const anyAccountLink = page.locator('a[href*="/lightning/r/Account/"], a[href*="/lightning/r/001"]').first();
    if (await anyAccountLink.isVisible().catch(() => false)) {
      await anyAccountLink.click();
      await page.waitForURL(/\/lightning\/r\/(?:Account|001)\//i, { timeout: 15000 }).catch(() => {});
      return true;
    }
  }

  return false;
}

// Runs the 'waitAndOpenAccountIfPresent' workflow.
async function waitAndOpenAccountIfPresent(
  page: Page,
  accountName: string,
  timeoutMs: number,
  allowAnyAccountLink = false
): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await openAccountFromResults(page, accountName, allowAnyAccountLink)) return true;
    await page.waitForTimeout(1500);
  }

  return false;
}

// Runs the 'waitForRecordToSettle' workflow.
async function waitForRecordToSettle(page: Page): Promise<void> {
  const loadingIndicators = [
    page.getByText(/^Loading$/i).first(),
    page.locator('[role="status"]').filter({ hasText: /loading/i }).first(),
  ];
  for (const indicator of loadingIndicators) {
    await indicator.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
  }
}

// Runs the 'verifyVisible' workflow.
async function verifyVisible(locator: Locator, timeout: number): Promise<boolean> {
  try {
    await expect(locator).toBeVisible({ timeout });
    return true;
  } catch {
    return false;
  }
}

// Runs the 'pushVerificationRow' workflow.
function pushVerificationRow(
  rows: VerificationRow[],
  field: string,
  entered: string,
  matched: boolean,
  observed: string
): void {
  rows.push({
    field,
    entered,
    observed,
    status: matched ? 'MATCH' : 'MISMATCH',
  });
}

// Returns the result of 'escapeMd'.
function escapeMd(value: string): string {
  return (value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
}

// Returns the result of 'readPositiveIntEnv'.
function readPositiveIntEnv(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

// Runs the 'searchRetryDelayMs' workflow.
function searchRetryDelayMs(attempt: number): number {
  if (attempt <= 2) return 3000;
  if (attempt <= 6) return 7000;
  return 12000;
}

// Returns the result of 'escapeRegex'.
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
