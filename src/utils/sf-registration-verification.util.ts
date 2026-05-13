import { expect, type Locator, type Page } from '@playwright/test';
import { loginToSalesforceViaSoapFrontdoor } from './salesforce-soap-auth.util';
import { escapeRegex } from './random.util';
import { normalizeInline } from './text.util';
import { delay } from './wait.util';

const DEFAULT_SALESFORCE_APP_NAME = 'Commerce Promocash';

export type VerificationRow = {
  field: string;
  entered: string;
  observed: string;
  status: 'MATCH' | 'MISMATCH';
};

export type SalesforceSearchAttemptDiagnostic = {
  attempt: number;
  elapsedMs: number;
  searchedValue: string;
  accountResultLinks: number;
  opened: boolean;
  url: string;
};

export type SalesforceSearchDiagnostics = {
  accountName: string;
  siret: string;
  maxWaitMs: number;
  success: boolean;
  attempts: SalesforceSearchAttemptDiagnostic[];
};

type SearchAndOpenAccountOptions = {
  attachAfterAttempts?: number;
  fallbackSearchValues?: string[];
  onDiagnostics?: (diagnostics: SalesforceSearchDiagnostics) => Promise<void> | void;
};

// Ensures the page is authenticated in Salesforce and optionally persists storage state for reuse.
export async function ensureAuthenticated(
  page: Page,
  homeUrl: string,
  persistAuthPath?: string
): Promise<void> {
  await gotoWithAbortRecovery(page, homeUrl);

  if (!(await isOnLogin(page))) {
    await ensureSalesforceAppSelected(page);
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

  await ensureSalesforceAppSelected(page);

  if (persistAuthPath) {
    await page.context().storageState({ path: persistAuthPath });
  }
}

// Navigates with bounded retries to tolerate transient Lightning navigation failures.
export async function gotoWithAbortRecovery(page: Page, url: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      return;
    } catch (error) {
      const message = String(error);
      const isRecoverableNavigationError = /ERR_ABORTED|ERR_TIMED_OUT|Timeout.*page\.goto|interrupted by another navigation/i.test(
        message
      );
      if (!isRecoverableNavigationError) throw error;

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
  const appLauncherDialog = appLauncherSurface(page);
  if (!(await appLauncherDialog.isVisible().catch(() => false))) return;

  const closeButton = appLauncherDialog.getByRole('button', { name: /close|fermer/i }).first();
  if (await closeButton.isVisible().catch(() => false)) {
    await closeButton.click();
    return;
  }

  await page.keyboard.press('Escape');
}

// Ensures Salesforce Lightning is running in the expected app before tests use global search/navigation.
export async function ensureSalesforceAppSelected(
  page: Page,
  appName = configuredSalesforceAppName()
): Promise<void> {
  const expectedAppName = appName.trim();
  if (!expectedAppName) return;

  await waitForLightningShell(page);
  await closeAppLauncherIfOpen(page);

  if (await currentSalesforceAppIs(page, expectedAppName)) return;

  await openSalesforceAppLauncher(page);
  await selectSalesforceAppFromLauncher(page, expectedAppName);

  await expect
    .poll(async () => currentSalesforceAppIs(page, expectedAppName), {
      timeout: 60000,
      intervals: [1000, 2000, 3000],
      message: `Waiting for Salesforce app "${expectedAppName}" to become active.`,
    })
    .toBeTruthy();

  await closeAppLauncherIfOpen(page);
}

// Repeatedly searches by SIRET and opens the account once Salesforce indexing catches up.
export async function searchAndOpenAccount(
  page: Page,
  accountName: string,
  siret: string,
  options: SearchAndOpenAccountOptions = {}
): Promise<void> {
  const siretSearch = siret?.trim();
  if (!siretSearch) {
    throw new Error('SIRET is required for Salesforce verification. Registration output is missing SIRET.');
  }

  const initialDelayMs = readPositiveIntEnv('SF_SEARCH_INITIAL_DELAY_MS', 10000);
  if (initialDelayMs > 0) {
    await delay(initialDelayMs);
  }

  const maxWaitMs = readPositiveIntEnv('SF_SEARCH_SYNC_TIMEOUT_MS', 300000);
  const startedAt = Date.now();
  let attempt = 0;
  const attempts: SalesforceSearchAttemptDiagnostic[] = [];
  const attachAfterAttempts = options.attachAfterAttempts ?? 2;
  const searchValues = Array.from(
    new Set([siretSearch, ...(options.fallbackSearchValues ?? [])].map((value) => value.trim()).filter(Boolean))
  );

  while (Date.now() - startedAt < maxWaitMs) {
    for (const searchValue of searchValues) {
      if (Date.now() - startedAt >= maxWaitMs) break;

      attempt += 1;
      await searchFromGlobalSearch(page, searchValue);

      const opened = await waitAndOpenAccountIfPresent(page, accountName, 12000, true);
      const diagnostic = await buildSearchAttemptDiagnostic(page, attempt, startedAt, searchValue, opened);
      attempts.push(diagnostic);

      if (opened) {
        if (attempts.length >= attachAfterAttempts) {
          await options.onDiagnostics?.({
            accountName,
            siret: siretSearch,
            maxWaitMs,
            success: true,
            attempts,
          });
        }
        return;
      }
    }

    await delay(searchRetryDelayMs(attempt));
  }

  await options.onDiagnostics?.({
    accountName,
    siret: siretSearch,
    maxWaitMs,
    success: false,
    attempts,
  });

  throw new Error(
    `Account "${accountName}" (SIRET: ${siret}) was not found via Salesforce global search after waiting ${Math.round(
      maxWaitMs / 1000
    )}s. Searched values: ${searchValues.join(', ')}.`
  );
}

// Repeatedly searches by unique contact email and opens that Contact record once indexed.
export async function searchAndOpenContactByEmail(page: Page, contactEmail: string): Promise<void> {
  const emailSearch = contactEmail.trim();
  if (!emailSearch) {
    throw new Error('Contact email is required for Salesforce contact search.');
  }

  const initialDelayMs = readPositiveIntEnv('SF_SEARCH_INITIAL_DELAY_MS', 10000);
  if (initialDelayMs > 0) {
    await delay(initialDelayMs);
  }

  const maxWaitMs = readPositiveIntEnv('SF_SEARCH_SYNC_TIMEOUT_MS', 300000);
  const startedAt = Date.now();
  let attempt = 0;

  while (Date.now() - startedAt < maxWaitMs) {
    attempt += 1;
    await searchFromGlobalSearch(page, emailSearch);

    if (await waitAndOpenContactByEmailIfPresent(page, emailSearch, 12000)) return;

    await delay(searchRetryDelayMs(attempt));
  }

  throw new Error(
    `Contact with email "${contactEmail}" was not found via Salesforce global search after waiting ${Math.round(
      maxWaitMs / 1000
    )}s.`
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

  const accountNamePattern = new RegExp(escapeRegex(companyName), 'i');
  const accountHeading = page.getByRole('heading', { name: accountNamePattern }).first();
  let hasAccountName = await verifyVisible(accountHeading, 15000);

  if (!hasAccountName) {
    hasAccountName = await verifyFieldHasValue(page, /^Account Name$|^Nom du compte$/i, accountNamePattern);
  }

  if (!hasAccountName) {
    hasAccountName = await verifyVisible(page.getByText(accountNamePattern).first(), 15000);
  }

  // Handles push verification row for the current workflow.
  pushVerificationRow(rows, 'Account Name', companyName, hasAccountName, hasAccountName ? companyName : 'Not visible');
  if (!hasAccountName) {
    throw new Error(`Account name "${companyName}" is not visible on the record page.`);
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
  await waitForUrlIfPossible(page, /\/lightning\/r\/(?:Account|001)\//i, 20000, 'assertNonRestrictiveAccountDetails');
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

  const relatedEmailLink = page.locator('a[href^="mailto:"]').filter({ hasText: new RegExp(escapeRegex(contactEmail), 'i') });
  let hasEmailInRelated = await anyVisible(relatedEmailLink, 30000);
  if (!hasEmailInRelated) {
    hasEmailInRelated = await verifyVisible(page.getByText(new RegExp(escapeRegex(contactEmail), 'i')).first(), 30000);
  }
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
  await waitForUrlIfPossible(page, /\/lightning\/r\/(?:Account|001)\//i, 20000, 'assertRestrictiveAccountDetails');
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

  // Use label-anchored lookup instead of dynamic tab ids (e.g. #tab-3), which are unstable in Salesforce Lightning.
  const billingField = page
    .locator('[role="listitem"], li')
    .filter({ has: page.getByText(/^Contact de facturation$/i) })
    .first();

  for (let attempt = 0; attempt < 12; attempt++) {
    if (await billingField.isVisible().catch(() => false)) break;
    await page.mouse.wheel(0, 1200);
    await delay(200);
  }

  const billingLabel = billingField.getByText(/^Contact de facturation$/i).first();
  await expect(billingLabel).toBeVisible({ timeout: 30000 });
  await billingLabel.scrollIntoViewIfNeeded();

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

}

// Verifies restrictive account requirements including Lead status and blank customer number.
export async function assertRestrictiveAccountDetails(page: Page, rows: VerificationRow[]): Promise<void> {
  await waitForUrlIfPossible(page, /\/lightning\/r\/(?:Account|001)\//i, 20000, 'assertAssociatedContactDetails');
  await waitForRecordToSettle(page);

  const statusValue = await readSummaryFieldValue(page, /^statut fiche client$/i);
  const hasLeadStatus = !!statusValue && /(^|\W)lead(\W|$)/i.test(statusValue);
  pushVerificationRow(rows, 'Account Status', 'Lead', hasLeadStatus, statusValue ?? 'Not visible');
  if (!hasLeadStatus) {
    throw new Error('Account status "Lead" is not visible on the account record.');
  }

  const customerLabelPattern = /^num(?:\u00e9|e)ro client$/i;
  const customerNumberValue = await readFieldValueNearLabel(page, customerLabelPattern);
  const isCustomerNumberBlank = !customerNumberValue;
  pushVerificationRow(
    rows,
    'Numero Client',
    'Blank',
    isCustomerNumberBlank,
    customerNumberValue ?? 'Blank'
  );
  if (!isCustomerNumberBlank) {
    throw new Error(`Expected "Numero Client" to be blank, but observed "${customerNumberValue}".`);
  }
}

// Verifies account fields after buyer activation: status is Prospect (not Lead) and customer number is populated.
export async function assertPostBuyerActivationAccountDetails(page: Page, rows: VerificationRow[]): Promise<void> {
  await waitForUrlIfPossible(page, /\/lightning\/r\/(?:Account|001)\//i, 60000, 'assertPostBuyerActivationAccountDetails');
  await waitForRecordToSettle(page);

  await expect
    .poll(async () => await readSummaryFieldValue(page, /^statut fiche client$/i), {
      timeout: 120000,
      intervals: [500, 1000, 2000, 3000, 5000],
      message: 'Waiting for "Statut fiche client" to transition to Prospect after activation.',
    })
    .toMatch(/(^|\W)prospect(\W|$)/i);

  const statusValue = await readSummaryFieldValue(page, /^statut fiche client$/i);
  const hasProspectStatus = !!statusValue && /(^|\W)prospect(\W|$)/i.test(statusValue);
  const hasLeadStatus = !!statusValue && /(^|\W)lead(\W|$)/i.test(statusValue);
  const isProspectNotLead = hasProspectStatus && !hasLeadStatus;
  pushVerificationRow(
    rows,
    'Account Status (Post Activation)',
    'Prospect (not Lead)',
    isProspectNotLead,
    statusValue ?? 'Not visible'
  );
  if (!isProspectNotLead) {
    throw new Error('Post-activation account status is not valid. Expected "Prospect" and not "Lead".');
  }

  const customerLabelPattern = /^num(?:\u00e9|e)ro client$/i;
  await expect
    .poll(async () => await readFieldValueNearLabel(page, customerLabelPattern), {
      timeout: 120000,
      intervals: [500, 1000, 2000, 3000, 5000],
      message: 'Waiting for "Numero Client" to be populated after activation.',
    })
    .not.toBeNull();

  const customerNumberValue = await readFieldValueNearLabel(page, customerLabelPattern);
  const hasCustomerNumber = !!customerNumberValue;
  pushVerificationRow(
    rows,
    'Numero Client (Post Activation)',
    'Populated',
    hasCustomerNumber,
    customerNumberValue ?? 'Blank'
  );
  if (!hasCustomerNumber) {
    throw new Error('Post-activation "Numero Client" is blank.');
  }
}

// Verifies account fields after reject action: status remains Lead (not Prospect) and customer number stays blank.
export async function assertPostRejectAccountDetails(page: Page, rows: VerificationRow[]): Promise<void> {
  await waitForUrlIfPossible(page, /\/lightning\/r\/(?:Account|001)\//i, 60000, 'assertPostRejectAccountDetails');
  await waitForRecordToSettle(page);

  const statusPattern = /^statut fiche client$/i;
  await expect
    .poll(async () => await readSummaryFieldValue(page, statusPattern), {
      timeout: 60000,
      intervals: [500, 1000, 2000, 3000, 5000],
      message: 'Waiting for "Statut fiche client" after reject action.',
    })
    .not.toBeNull();

  const statusValue =
    (await readSummaryFieldValue(page, statusPattern)) ?? (await readFieldValueNearLabel(page, statusPattern));
  const hasLeadStatus = !!statusValue && /(^|\W)lead(\W|$)/i.test(statusValue);
  const hasProspectStatus = !!statusValue && /(^|\W)prospect(\W|$)/i.test(statusValue);
  const isLeadNotProspect = hasLeadStatus && !hasProspectStatus;
  pushVerificationRow(
    rows,
    'Account Status (Post Reject)',
    'Lead (not Prospect)',
    isLeadNotProspect,
    statusValue ?? 'Not visible'
  );
  if (!isLeadNotProspect) {
    throw new Error('Post-reject account status is not valid. Expected "Lead" and not "Prospect".');
  }

  const customerLabelPattern = /^num(?:\u00e9|e)ro client$/i;
  const customerNumberValue = await readFieldValueNearLabel(page, customerLabelPattern);
  const isCustomerNumberBlank = !customerNumberValue;
  pushVerificationRow(
    rows,
    'Numero Client (Post Reject)',
    'Blank',
    isCustomerNumberBlank,
    customerNumberValue ?? 'Blank'
  );
  if (!isCustomerNumberBlank) {
    throw new Error(`Post-reject "Numero Client" should remain blank, but observed "${customerNumberValue}".`);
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

async function waitForLightningShell(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        if (!/\/lightning\//i.test(page.url())) return false;
        return (
          (await page.getByRole('button', { name: /app launcher|lanceur d'applications|lanceur d.application/i }).first().isVisible().catch(() => false)) ||
          (await page.getByRole('button', { name: /search|rechercher/i }).first().isVisible().catch(() => false)) ||
          (await page
            .getByRole('searchbox', { name: /Search Salesforce|Rechercher dans Salesforce|search|rechercher/i })
            .first()
            .isVisible()
            .catch(() => false))
        );
      },
      {
        timeout: 60000,
        intervals: [1000, 2000, 3000],
        message: 'Waiting for Salesforce Lightning shell before app selection.',
      }
    )
    .toBeTruthy();
}

async function currentSalesforceAppIs(page: Page, appName: string): Promise<boolean> {
  const exactAppPattern = exactTextPattern(appName);
  const headerCandidates = [
    page.locator('one-appnav').getByText(exactAppPattern).first(),
    page.getByRole('navigation', { name: /Global Header/i }).first().getByText(exactAppPattern).first(),
    page.locator('header').getByText(exactAppPattern).first(),
    page.locator('[class*="context-bar"], [class*="appName"]').getByText(exactAppPattern).first(),
  ];

  for (const candidate of headerCandidates) {
    if (await candidate.isVisible().catch(() => false)) return true;
  }

  return false;
}

async function openSalesforceAppLauncher(page: Page): Promise<void> {
  const launcherButton = page
    .getByRole('button', { name: /app launcher|lanceur d'applications|lanceur d.application/i })
    .first();
  await expect(launcherButton).toBeVisible({ timeout: 30000 });
  await launcherButton.click();

  await expect
    .poll(async () => await appLauncherSurface(page).isVisible().catch(() => false), {
      timeout: 15000,
      intervals: [500, 1000, 2000],
      message: 'Waiting for Salesforce App Launcher to open.',
    })
    .toBeTruthy();
}

async function selectSalesforceAppFromLauncher(page: Page, appName: string): Promise<void> {
  const searchInput = appLauncherSearchInput(page);
  if (await searchInput.isVisible().catch(() => false)) {
    await searchInput.fill(appName);
  }

  if (await clickSalesforceAppLauncherResult(page, appName)) return;

  const viewAll = appLauncherSurface(page).getByRole('button', { name: /view all|afficher tout/i }).first();
  if (await viewAll.isVisible().catch(() => false)) {
    await viewAll.click();
    const expandedSearchInput = appLauncherSearchInput(page);
    await expect(expandedSearchInput).toBeVisible({ timeout: 15000 });
    await expandedSearchInput.fill(appName);
    if (await clickSalesforceAppLauncherResult(page, appName)) return;
  }

  throw new Error(`Unable to find Salesforce app "${appName}" in the App Launcher.`);
}

async function clickSalesforceAppLauncherResult(page: Page, appName: string): Promise<boolean> {
  const launcher = appLauncherSurface(page);
  const exactAppPattern = exactTextPattern(appName);
  const appNamePattern = new RegExp(escapeRegex(appName), 'i');
  const candidates = [
    launcher.getByRole('link', { name: exactAppPattern }).first(),
    launcher.getByRole('button', { name: exactAppPattern }).first(),
    launcher.locator('a, button').filter({ hasText: exactAppPattern }).first(),
    launcher.locator('a, button').filter({ hasText: appNamePattern }).first(),
    launcher.getByText(exactAppPattern).first(),
  ];

  for (const candidate of candidates) {
    if (!(await candidate.isVisible().catch(() => false))) continue;
    await candidate.scrollIntoViewIfNeeded().catch(() => undefined);
    await candidate.click({ timeout: 10000 });
    return true;
  }

  return false;
}

function appLauncherSurface(page: Page): Locator {
  const namedDialog = page
    .getByRole('dialog', { name: /app launcher|lanceur d'applications|lanceur d.application|applications/i })
    .first();
  const dialogWithSearch = page
    .locator('[role="dialog"]')
    .filter({ has: page.locator('input[placeholder*="Search apps"], input[placeholder*="Rechercher"]') })
    .first();
  return namedDialog.or(dialogWithSearch).first();
}

function appLauncherSearchInput(page: Page): Locator {
  const launcher = appLauncherSurface(page);
  return launcher
    .getByRole('textbox', { name: /search apps|search|rechercher/i })
    .or(launcher.locator('input[placeholder*="Search apps"], input[placeholder*="Search"], input[placeholder*="Rechercher"]'))
    .first();
}

function configuredSalesforceAppName(): string {
  return process.env.SF_APP_NAME?.trim() || DEFAULT_SALESFORCE_APP_NAME;
}

function exactTextPattern(value: string): RegExp {
  return new RegExp(`^\\s*${escapeRegex(value)}\\s*$`, 'i');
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

  const directCandidates = [
    page
      .getByRole('searchbox', { name: /Search Salesforce|Rechercher dans Salesforce|search|rechercher/i })
      .first(),
    page
      .getByRole('combobox', { name: /Search Salesforce|Rechercher dans Salesforce|search|rechercher/i })
      .first(),
    page
      .locator(
        'input[placeholder*="Search Salesforce"], input[placeholder*="Search"], input[placeholder*="Rechercher"]'
      )
      .first(),
  ];

  for (const candidate of directCandidates) {
    if (await tryFillAndEnter(candidate, value)) return;
  }

  const openSearch = page.getByRole('button', { name: /search|rechercher/i }).first();
  const searchDialogBeforeClick = page.getByRole('dialog', { name: /search|rechercher/i }).first();
  if (
    !(await searchDialogBeforeClick.isVisible().catch(() => false)) &&
    (await openSearch.isVisible().catch(() => false))
  ) {
    await openSearch.click();
  }

  const searchDialog = page.getByRole('dialog', { name: /search|rechercher/i }).first();
  await waitForVisibleIfPossible(searchDialog, 8000, 'searchFromGlobalSearch: search dialog');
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

  for (const candidate of directCandidates) {
    if (await tryFillAndEnter(candidate, value)) return;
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
    await waitForUrlIfPossible(page, /\/lightning\/r\/(?:Account|001)\//i, 15000, 'openAccountFromResults: named link');
    return true;
  }

  if (allowAnyAccountLink) {
    const anyAccountLink = page.locator('a[href*="/lightning/r/Account/"], a[href*="/lightning/r/001"]').first();
    if (await anyAccountLink.isVisible().catch(() => false)) {
      await anyAccountLink.click();
      await waitForUrlIfPossible(page, /\/lightning\/r\/(?:Account|001)\//i, 15000, 'openAccountFromResults: any account link');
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
    await delay(1500);
  }

  return false;
}

async function waitAndOpenContactByEmailIfPresent(page: Page, contactEmail: string, timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  const emailPattern = new RegExp(escapeRegex(contactEmail), 'i');

  while (Date.now() - start < timeoutMs) {
    const contactRow = page
      .locator('[role="row"], tbody tr, article, li')
      .filter({ has: page.getByText(emailPattern) })
      .first();
    const contactLink = contactRow.locator('a[href*="/lightning/r/Contact/"], a[href*="/lightning/r/003"]').first();
    if (await contactLink.isVisible().catch(() => false)) {
      await contactLink.click();
      await waitForUrlIfPossible(page, /\/lightning\/r\/(?:Contact|003)\//i, 15000, 'waitAndOpenContactByEmailIfPresent');
      return true;
    }

    const directMailLink = page.locator(`a[href^="mailto:${contactEmail}"]`).first();
    if (await directMailLink.isVisible().catch(() => false)) {
      const row = directMailLink.locator('xpath=ancestor::*[@role="row" or self::tr or self::article or self::li][1]');
      const rowContactLink = row.locator('a[href*="/lightning/r/Contact/"], a[href*="/lightning/r/003"]').first();
      if (await rowContactLink.isVisible().catch(() => false)) {
        await rowContactLink.click();
        await waitForUrlIfPossible(page, /\/lightning\/r\/(?:Contact|003)\//i, 15000, 'waitAndOpenContactByEmailIfPresent');
        return true;
      }
    }

    await delay(1500);
  }

  return false;
}

async function buildSearchAttemptDiagnostic(
  page: Page,
  attempt: number,
  startedAt: number,
  searchedValue: string,
  opened: boolean
): Promise<SalesforceSearchAttemptDiagnostic> {
  const accountResultLinks = await page
    .locator('a[href*="/lightning/r/Account/"], a[href*="/lightning/r/001"]')
    .count()
    .catch(() => 0);

  return {
    attempt,
    elapsedMs: Date.now() - startedAt,
    searchedValue,
    accountResultLinks,
    opened,
    url: page.url(),
  };
}

// Waits for common record-level loading indicators to disappear before field assertions start.
async function waitForRecordToSettle(page: Page): Promise<void> {
  const loadingIndicators = [
    page.getByText(/^Loading$/i).first(),
    page.locator('[role="status"]').filter({ hasText: /loading/i }).first(),
  ];
  for (const indicator of loadingIndicators) {
    await waitForHiddenIfPossible(indicator, 15000, 'waitForRecordToSettle: loading indicator');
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

async function anyVisible(locator: Locator, timeout: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const count = await locator.count().catch(() => 0);
    for (let index = 0; index < count; index++) {
      if (await locator.nth(index).isVisible().catch(() => false)) return true;
    }
    await delay(500);
  }
  return false;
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

// Extracts the first meaningful value rendered near a label, skipping helper/action labels.
async function readFieldValueNearLabel(page: Page, labelPattern: RegExp): Promise<string | null> {
  const containerSelectors = ['[role="listitem"]', 'li', 'div'];

  for (const selector of containerSelectors) {
    const scoped = page.locator(selector).filter({ has: page.getByText(labelPattern) });
    const count = await scoped.count().catch(() => 0);

    for (let i = 0; i < count; i++) {
      const container = scoped.nth(i);
      const rawText = await container.innerText().catch(() => '');
      if (!rawText.trim()) continue;

      const lines = rawText
        .split(/\r?\n+/)
        .map((part) => normalizeInline(part))
        .filter(Boolean);

      // Wide containers often include unrelated values; skip those for strict blank checks.
      if (selector === 'div' && lines.length > 8) continue;

      const meaningful = lines.filter((line) => {
        if (labelPattern.test(line)) return false;
        if (/^(edit|help)\b/i.test(line)) return false;
        if (/^open\b/i.test(line)) return false;
        return true;
      });

      if (meaningful.length > 0) {
        return meaningful[0];
      }

      // Label is visible and no value-like content appears in this container.
      return null;
    }
  }

  return null;
}

// Reads a field value from the compact summary block (label paragraph + immediate value sibling).
async function readSummaryFieldValue(page: Page, labelPattern: RegExp): Promise<string | null> {
  const summaryLabel = page.locator('p').filter({ hasText: labelPattern }).first();
  if (!(await summaryLabel.isVisible().catch(() => false))) return null;

  const valueSibling = summaryLabel.locator('xpath=following-sibling::*[1]').first();
  if (!(await valueSibling.isVisible().catch(() => false))) return null;

  const valueText = normalizeInline((await valueSibling.innerText().catch(() => '')).trim());
  if (!valueText) return null;
  return valueText;
}

// Escapes markdown cell delimiters/newlines to keep summary table rendering valid.
function escapeMd(value: string): string {
  return (value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
}

// Waits for URL when possible and logs context instead of silently swallowing failures.
async function waitForUrlIfPossible(page: Page, pattern: RegExp, timeout: number, context: string): Promise<void> {
  try {
    await page.waitForURL(pattern, { timeout });
  } catch (error) {
    if (!pattern.test(page.url())) {
      console.warn(
        `${context}: waitForURL did not match "${String(pattern)}". Current URL: ${page.url()}. Cause: ${String(error)}`
      );
    }
  }
}

// Waits for a locator to appear when available; logs when timeout is reached.
async function waitForVisibleIfPossible(locator: Locator, timeout: number, context: string): Promise<void> {
  try {
    await locator.waitFor({ state: 'visible', timeout });
  } catch (error) {
    console.warn(`${context}: visible wait timed out. Cause: ${String(error)}`);
  }
}

// Waits for a locator to hide and logs when it remains visible.
async function waitForHiddenIfPossible(locator: Locator, timeout: number, context: string): Promise<void> {
  try {
    await locator.waitFor({ state: 'hidden', timeout });
  } catch (error) {
    console.warn(`${context}: hidden wait timed out. Cause: ${String(error)}`);
  }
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

