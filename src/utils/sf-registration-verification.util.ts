import { expect, type Locator, type Page } from '@playwright/test';
import { loginToSalesforceViaSoapFrontdoor } from './salesforce-soap-auth.util';
import { escapeRegex } from './random.util';

export type VerificationRow = {
  field: string;
  entered: string;
  observed: string;
  status: 'MATCH' | 'MISMATCH';
};

// Ensures the page is authenticated in Salesforce and optionally persists storage state for reuse.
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

// Navigates with bounded retries to tolerate transient ERR_ABORTED/interrupted navigation races in Lightning.
export async function gotoWithAbortRecovery(page: Page, url: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      return;
    } catch (error) {
      const message = String(error);
      const isNavigationRace = /ERR_ABORTED|interrupted by another navigation/i.test(message);
      if (!isNavigationRace) throw error;

      try {
        await page.waitForLoadState('domcontentloaded');
      } catch (waitError) {
        console.warn(
          `gotoWithAbortRecovery: load state wait failed on retry ${attempt + 1}/3 for ${url}. Cause: ${String(waitError)}`
        );
      }
      if (/\/lightning\//i.test(page.url())) return;
    }
  }

  throw new Error(`Navigation did not stabilize after retries for URL: ${url}`);
}

// Closes the app launcher dialog when it blocks interactions, using button-first then Escape fallback.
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

// Repeatedly searches by SIRET and opens the account once Salesforce indexing catches up.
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

// Verifies core account fields on the record page and records match/mismatch rows for reporting.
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
  // Handles push verification row for the current workflow.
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

    // Handles push verification row for the current workflow.
    pushVerificationRow(rows, 'SIRET', siret, hasSiret, hasSiret ? siret : 'Not visible');
    if (!hasSiret) {
      throw new Error(`SIRET "${siret}" is not visible on the account record.`);
    }
  }

  if (city?.trim()) {
    const cityExactLink = page.getByRole('link', { name: new RegExp(`^${escapeRegex(city)}$`, 'i') }).first();
    if (await verifyVisible(cityExactLink, 5000)) {
      // Handles push verification row for the current workflow.
      pushVerificationRow(rows, 'City', city, true, city);
      return;
    }

    const cityText = page.getByText(new RegExp(`\\b${escapeRegex(city)}\\b`, 'i')).first();
    const hasCity = await verifyVisible(cityText, 30000);
    // Handles push verification row for the current workflow.
    pushVerificationRow(rows, 'City', city, hasCity, hasCity ? city : 'Not visible');
    if (!hasCity) {
      throw new Error(`City "${city}" is not visible on the account record.`);
    }
  }
}

// Verifies associated contact email/account link either from card view or related list fallback path.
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
    // Handles push verification row for the current workflow.
    pushVerificationRow(rows, 'Contact Email', contactEmail, hasEmail, hasEmail ? contactEmail : 'Not visible');
    if (!hasEmail) {
      throw new Error(`Contact email "${contactEmail}" is not visible in associated contact card.`);
    }

    const accountLink = contactCardByEmail.getByRole('link', { name: new RegExp(escapeRegex(companyName), 'i') });
    const hasAccountLink = await verifyVisible(accountLink, 30000);
    // Handles push verification row for the current workflow.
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
  // Handles push verification row for the current workflow.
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
  // Handles push verification row for the current workflow.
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

// Verifies additional non-restrictive account requirements including status, customer number, and billing contact.
export async function assertNonRestrictiveAccountDetails(
  page: Page,
  rows: VerificationRow[],
  contactFirstName: string,
  contactLastName: string,
  customerNumberDigits = 9
): Promise<void> {
  await page.waitForURL(/\/lightning\/r\/(?:Account|001)\//i, { timeout: 20000 }).catch(() => {});
  await waitForRecordToSettle(page);

  const hasProspectStatus = await verifyFieldHasValue(page, /statut|status/i, /(^|\W)prospect(\W|$)/i);
  // Handles push verification row for the current workflow.
  pushVerificationRow(rows, 'Account Status', 'Prospect', hasProspectStatus, hasProspectStatus ? 'Prospect' : 'Not visible');
  if (!hasProspectStatus) {
    throw new Error('Account status "Prospect" is not visible on the account record.');
  }

  const customerLabelPattern = /^num(?:\u00e9|e)ro client$/i;
  const customerNumberPattern = new RegExp(`\\b\\d{${customerNumberDigits}}\\b`);
  const customerNumber = await findValueNearLabel(page, customerLabelPattern, customerNumberPattern);
  const hasValidCustomerNumber = !!customerNumber && customerNumberPattern.test(customerNumber);
  // Handles push verification row for the current workflow.
  pushVerificationRow(
    rows,
    'Numero Client',
    `${customerNumberDigits}-digit number`,
    hasValidCustomerNumber,
    customerNumber ?? 'Not visible'
  );
  if (!hasValidCustomerNumber) {
    throw new Error(`A valid ${customerNumberDigits}-digit customer number is not visible near "Numero Client".`);
  }

  const associatedSection = page.getByRole('article', { name: /contacts associ(?:\u00e9|e)s/i }).first();

  const hasAssociatedSection = await verifyVisible(associatedSection, 30000);
  // Handles push verification row for the current workflow.
  pushVerificationRow(
    rows,
    'Contacts associes section',
    'Visible',
    hasAssociatedSection,
    hasAssociatedSection ? 'Visible' : 'Not visible'
  );
  if (!hasAssociatedSection) {
    throw new Error('The "Contacts associes" section is not visible on the account record.');
  }

  const associatedContactLinks = associatedSection.locator('h3 a').filter({ hasText: /\S/ });

  const associatedCount = await associatedContactLinks.count();
  const hasSingleAssociatedContact = associatedCount === 1;
  // Handles push verification row for the current workflow.
  pushVerificationRow(rows, 'Contacts associes count', '1', hasSingleAssociatedContact, String(associatedCount));
  if (!hasSingleAssociatedContact) {
    throw new Error(`Expected exactly 1 associated contact in "Contacts associes", but found ${associatedCount}.`);
  }

  const associatedContactName = normalizeInline(
    (
      await associatedContactLinks
        .first()
        .innerText()
        .catch(() => '')
    ).trim()
  );
  if (!associatedContactName) {
    throw new Error('Unable to read the associated contact name from "Contacts associes".');
  }

  const expectedContactNamePattern = new RegExp(
    `${escapeRegex(contactFirstName)}.*${escapeRegex(contactLastName)}|${escapeRegex(contactLastName)}.*${escapeRegex(contactFirstName)}`,
    'i'
  );
  const isExpectedAssociatedContact = expectedContactNamePattern.test(associatedContactName);
  // Handles push verification row for the current workflow.
  pushVerificationRow(
    rows,
    'Associated Contact Name',
    `${contactFirstName} ${contactLastName}`,
    isExpectedAssociatedContact,
    associatedContactName
  );
  if (!isExpectedAssociatedContact) {
    throw new Error(
      `Associated contact "${associatedContactName}" does not match expected contact "${contactFirstName} ${contactLastName}".`
    );
  }

  const detailsPanel = page.locator('#tab-3').first();
  for (let attempt = 0; attempt < 10; attempt++) {
    const found = await detailsPanel.getByText('Contact de facturation', { exact: true }).count();
    if (found > 0) break;
    await page.mouse.wheel(0, 1200);
    await page.waitForTimeout(200);
  }

  const billingLabel = detailsPanel.getByText('Contact de facturation', { exact: true }).first();
  await expect(billingLabel).toBeVisible({ timeout: 30000 });
  await billingLabel.scrollIntoViewIfNeeded();

  const billingField = billingLabel.locator('xpath=ancestor::*[@role="listitem" or self::li][1]');
  const billingContactLink = billingField.locator('a[href*="/lightning/r/Contact/"]').first();
  await expect(billingContactLink).toBeVisible({ timeout: 15000 });
  const billingContactValue = normalizeInline((await billingContactLink.innerText()).trim()) || null;
  const hasBillingContact = !!billingContactValue;
  // Handles push verification row for the current workflow.
  pushVerificationRow(
    rows,
    'Contact de facturation',
    `${contactFirstName} ${contactLastName}`,
    hasBillingContact,
    billingContactValue ?? 'Not visible'
  );
  if (!hasBillingContact) {
    throw new Error('No value is visible for "Contact de facturation".');
  }

  const isBillingSameAsAssociated = normalizeInline(billingContactValue ?? '') === associatedContactName;
  // Handles push verification row for the current workflow.
  pushVerificationRow(
    rows,
    'Billing vs Associated Contact',
    associatedContactName,
    isBillingSameAsAssociated,
    billingContactValue ?? 'Not visible'
  );
  if (!isBillingSameAsAssociated) {
    throw new Error(
      `"Contact de facturation" (${billingContactValue}) does not match associated contact (${associatedContactName}).`
    );
  }
}

// Builds a markdown table summary of verification rows for artifact attachment and failure diagnostics.
export function buildVerificationSummary(rows: VerificationRow[]): string {
  const header = '| Field | Entered | Observed in Salesforce | Status |\n|---|---|---|---|';
  const lines = rows.map((row) => {
    return `| ${escapeMd(row.field)} | ${escapeMd(row.entered)} | ${escapeMd(row.observed)} | ${row.status} |`;
  });
  return ['## Entered vs Verified', header, ...lines].join('\n');
}

// Detects Salesforce login page state from URL or username field visibility.
async function isOnLogin(page: Page): Promise<boolean> {
  const url = page.url();
  if (/my\.salesforce\.com\/\?ec=|login/i.test(url)) return true;
  return page.getByRole('textbox', { name: /username/i }).isVisible().catch(() => false);
}

// Attempts to fill a candidate search input and submit; returns false instead of throwing on unusable candidates.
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

// Opens global search and submits the provided value using whichever supported search control is currently rendered.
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

// Opens an account from search results by name, with optional fallback to any account link when names vary.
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

// Polls search results for a bounded window and opens the account as soon as it becomes visible.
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

// Waits for common record-level loading indicators to disappear before field assertions start.
async function waitForRecordToSettle(page: Page): Promise<void> {
  const loadingIndicators = [
    page.getByText(/^Loading$/i).first(),
    page.locator('[role="status"]').filter({ hasText: /loading/i }).first(),
  ];
  for (const indicator of loadingIndicators) {
    await indicator.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
  }
}

// Converts visibility assertions into boolean checks so callers can decide whether to throw or keep probing.
async function verifyVisible(locator: Locator, timeout: number): Promise<boolean> {
  try {
    await expect(locator).toBeVisible({ timeout });
    return true;
  } catch {
    return false;
  }
}

// Appends a normalized verification row used by markdown summary and mismatch assertions.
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

// Checks whether any container that includes the target label also contains a value matching the pattern.
async function verifyFieldHasValue(page: Page, labelPattern: RegExp, valuePattern: RegExp): Promise<boolean> {
  const scoped = page.locator('div, li, article, section').filter({ has: page.getByText(labelPattern) });
  const count = await scoped.count().catch(() => 0);

  for (let i = 0; i < count; i++) {
    const container = scoped.nth(i);
    const text = normalizeInline((await container.innerText().catch(() => '')).trim());
    if (valuePattern.test(text)) return true;
  }

  return false;
}

// Finds a nearby value for a given label by probing links, text chunks, and optional regex extraction.
async function findValueNearLabel(page: Page, labelPattern: RegExp, valuePattern?: RegExp): Promise<string | null> {
  const scoped = page.locator('div, li, article, section').filter({ has: page.getByText(labelPattern) });
  const count = await scoped.count().catch(() => 0);

  for (let i = 0; i < count; i++) {
    const container = scoped.nth(i);

    const linkText = normalizeInline((await container.locator('a').first().innerText().catch(() => '')).trim());
    if (linkText && !labelPattern.test(linkText) && (!valuePattern || valuePattern.test(linkText))) {
      return linkText;
    }

    const fullText = normalizeInline((await container.innerText().catch(() => '')).trim());
    const chunks = fullText.split(/\n+/).map((part) => normalizeInline(part)).filter(Boolean);
    for (const chunk of chunks) {
      if (labelPattern.test(chunk)) continue;
      if (!valuePattern || valuePattern.test(chunk)) return chunk;
    }

    if (valuePattern) {
      const match = fullText.match(valuePattern);
      if (match?.[0]) return normalizeInline(match[0]);
    }
  }

  return null;
}

// Normalizes inline text by collapsing whitespace for robust cross-layout comparisons.
function normalizeInline(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

// Escapes markdown cell delimiters/newlines to keep summary table rendering valid.
function escapeMd(value: string): string {
  return (value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
}

// Reads a positive integer env var safely and falls back when undefined/invalid.
function readPositiveIntEnv(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

// Computes backoff delay between account-search retries to balance SF indexing lag and test runtime.
function searchRetryDelayMs(attempt: number): number {
  if (attempt <= 2) return 3000;
  if (attempt <= 6) return 7000;
  return 12000;
}


