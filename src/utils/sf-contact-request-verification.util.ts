import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { type VerificationRow } from './sf-registration-verification.util';
import { escapeRegex } from './random.util';
import { optionalOnTimeout, warnOnFailure } from './soft-failure.util';
import { normalizeInline } from './text.util';
import { delay, pollAnyVisible, pollUntil, waitUntilHidden } from './wait.util';
// Performs resolve active salesforce page as part of the workflow.
export async function resolveActiveSalesforcePage(context: BrowserContext, sfHomeUrl: string): Promise<Page> {
  const targetHost = new URL(sfHomeUrl).host;
  const pages = context.pages().filter((p) => !p.isClosed());

  const exactHostMatch = pages.find((p) => {
    try {
      return new URL(p.url()).host === targetHost;
    } catch {
      return false;
    }
  });
  if (exactHostMatch) return exactHostMatch;

  return pages[pages.length - 1] ?? (await context.newPage());
}
// Performs open magasins tab as part of the workflow.
export async function openMagasinsTab(page: Page): Promise<void> {
  const magasinsTab = page
    .locator('nav[aria-label="Global"], nav[aria-label="Globale"], nav[aria-label="Global Navigation"]')
    .locator('a[href*="/lightning/o/Magasin__c/home"]')
    .first();

  if (await magasinsTab.isVisible({ timeout: 10000 }).catch(() => false)) {
    await magasinsTab.click({ timeout: 10000 });
  } else {
    await page.goto(new URL('/lightning/o/Magasin__c/list?filterName=Recent', page.url()).toString(), {
      waitUntil: 'domcontentloaded',
    });
  }

  await waitForMagasinsLanding(page);
}
// Performs switch to all list view as part of the workflow.
export async function switchToAllListView(page: Page): Promise<void> {
  const listViewSelector = page
    .getByRole('button', { name: /Select a List View:\s*Magasins|S[ée]lectionner une vue de liste:\s*Magasins/i })
    .first();
  await expect(listViewSelector).toBeVisible({ timeout: 20000 });
  await listViewSelector.click({ timeout: 10000 });

  const allListView = page
    .getByRole('option', { name: /^All$|^Tous$/i })
    .or(page.getByRole('link', { name: /^All$|^Tous$/i }))
    .or(page.getByText(/^All$|^Tous$/i))
    .first();
  await expect(allListView).toBeVisible({ timeout: 20000 });
  await allListView.click({ timeout: 10000 });

  await waitForListReady(page);
}
// Performs open store responsible user as part of the workflow.
export async function openStoreResponsibleUser(page: Page, storeName: string): Promise<string> {
  const listSearch = page
    .getByRole('searchbox', { name: /Search this list|Rechercher dans cette liste/i })
    .first();
  await expect(listSearch).toBeVisible({ timeout: 20000 });
  await listSearch.click();
  await listSearch.fill(storeName);
  await listSearch.press('Enter');
  await waitForListReady(page);

  const responsibleName = await clickResponsibleUserInStoreRow(page, storeName);
  await expect(page).toHaveURL(/\/lightning\/r\/User\//i, { timeout: 30000 });
  return responsibleName;
}

// Resolves active Salesforce page from a root page without exposing BrowserContext usage in specs.
export async function resolveActiveSalesforcePageFromRoot(page: Page, sfHomeUrl: string): Promise<Page> {
  return resolveActiveSalesforcePage(page.context(), sfHomeUrl);
}

// Opens a Magasin record and verifies "Restrictif - Création client" checked state, returning screenshot evidence.
export async function verifyMagasinRestrictifCreationClientState(
  page: Page,
  storeName: string,
  expectedChecked: boolean
): Promise<Buffer> {
  const listSearch = page.getByRole('searchbox', { name: /Search this list|Rechercher dans cette liste/i }).first();
  await expect(listSearch).toBeVisible({ timeout: 20000 });
  await listSearch.fill(storeName);
  await listSearch.press('Enter');
  await waitForListReady(page);

  const storeLink = page.getByRole('link', { name: new RegExp(`^${escapeRegex(storeName)}$`, 'i') }).first();
  await expect(storeLink).toBeVisible({ timeout: 30000 });
  await storeLink.click();
  await warnOnFailure(`Magasin record URL did not match after opening store "${storeName}". Current URL: ${page.url()}`, () =>
    page.waitForURL(/\/lightning\/r\/Magasin__c\//i, { timeout: 30000 })
  );

  const fieldLabel = /Restrictif\s*-\s*Cr(?:\u00e9|e)ation client/i;
  const labelText = page.getByText(fieldLabel).first();
  const readRestrictifState = async (): Promise<boolean | null> => {
    const labeledInput = page.getByLabel(fieldLabel).first();
    if (await labeledInput.isVisible().catch(() => false)) {
      return await labeledInput.isChecked().catch(() => false);
    }

    const namedCheckbox = page.getByRole('checkbox', { name: fieldLabel }).first();
    if (await namedCheckbox.isVisible().catch(() => false)) {
      const ariaChecked = (await namedCheckbox.getAttribute('aria-checked'))?.toLowerCase();
      if (ariaChecked === 'true') return true;
      if (ariaChecked === 'false') return false;
    }

    const fieldListItem = page
      .locator('[role="listitem"], li, .slds-form-element, .slds-item')
      .filter({ has: page.getByText(fieldLabel) })
      .first();
    if (await fieldListItem.isVisible().catch(() => false)) {
      const text = normalizeInline((await fieldListItem.innerText().catch(() => '')).trim());
      if (/(^|\W)(true|vrai|oui|checked|coch[ée])(\W|$)/i.test(text)) return true;
      if (/(^|\W)(false|faux|non|unchecked|d[ée]coch[ée])(\W|$)/i.test(text)) return false;

      const inputInsideField = fieldListItem.locator('input[type="checkbox"]').first();
      if (await inputInsideField.isVisible().catch(() => false)) {
        return await inputInsideField.isChecked().catch(() => false);
      }

      const roleCheckboxInsideField = fieldListItem.locator('[role="checkbox"]').first();
      if (await roleCheckboxInsideField.isVisible().catch(() => false)) {
        const ariaChecked = (await roleCheckboxInsideField.getAttribute('aria-checked'))?.toLowerCase();
        if (ariaChecked === 'true') return true;
        if (ariaChecked === 'false') return false;
      }
    }

    return null;
  };

  await expect
    .poll(
      async () => {
        if (await labelText.isVisible().catch(() => false)) return true;
        await page.mouse.wheel(0, 900);
        return false;
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for "Restrictif - Création client" field on Magasin details page.',
      }
    )
    .toBeTruthy();

  await warnOnFailure('Failed to scroll Restrictif field label into view before reading checked state', () =>
    labelText.scrollIntoViewIfNeeded()
  );

  await expect
    .poll(readRestrictifState, {
      timeout: 30000,
      intervals: [250, 500, 1000, 2000],
      message: 'Waiting for a readable checked state of "Restrictif - Création client".',
    })
    .not.toBeNull();
  const isChecked = (await readRestrictifState()) as boolean;

  if (isChecked !== expectedChecked) {
    throw new Error(
      `Expected "Restrictif - Création client" for store "${storeName}" to be ${expectedChecked ? 'checked' : 'unchecked'}, but observed ${isChecked ? 'checked' : 'unchecked'}.`
    );
  }

  const fieldContainerByLabel = labelText.locator(
    'xpath=ancestor::*[@role="listitem" or self::li or contains(@class,"slds-form-element")][1]'
  );
  if (await fieldContainerByLabel.isVisible().catch(() => false)) {
    await warnOnFailure('Failed to scroll Restrictif field container into view before screenshot', () =>
      fieldContainerByLabel.scrollIntoViewIfNeeded()
    );
    return fieldContainerByLabel.screenshot();
  }

  const explicitValueBlock = page
    .locator('[role="listitem"], li')
    .filter({ has: page.getByText(fieldLabel) })
    .filter({ has: page.getByText(/True|False|Vrai|Faux|Oui|Non/i) })
    .first();
  if (await explicitValueBlock.isVisible().catch(() => false)) {
    await warnOnFailure('Failed to scroll explicit Restrictif value block into view before screenshot', () =>
      explicitValueBlock.scrollIntoViewIfNeeded()
    );
    return explicitValueBlock.screenshot();
  }

  // Last resort: keep a small clipped screenshot around the label area rather than full page.
  const labelBox = await labelText.boundingBox();
  if (labelBox) {
    const viewport = page.viewportSize();
    return page.screenshot({
      clip: {
        x: Math.max(0, labelBox.x - 40),
        y: Math.max(0, labelBox.y - 80),
        width: Math.min(labelBox.width + 520, Math.max(200, viewport?.width ?? 1280)),
        height: Math.max(180, labelBox.height + 180),
      },
    });
  }

  return page.screenshot({ fullPage: true });
}
// Waits for wait for lightning shell ready to reach a stable state.
export async function waitForLightningShellReady(page: Page): Promise<void> {
  const globalHeader = page.getByRole('navigation', { name: /En-t.te global|Global Header/i }).first();
  const searchButton = page.getByRole('button', { name: /Rechercher|Search/i }).first();
  await expect(globalHeader).toBeVisible({ timeout: 30000 });
  await expect(searchButton).toBeVisible({ timeout: 30000 });
  await waitForListReady(page);
}
// Performs open contact request from notifications as part of the workflow.
export async function openContactRequestFromNotifications(
  page: Page,
  expectedTextPattern: RegExp,
  expectedRecordPattern?: RegExp
): Promise<void> {
  await waitForLightningShellReady(page);
  const notificationsButton = page.getByRole('button', { name: /Notifications/i }).first();
  await expect(notificationsButton).toBeVisible({ timeout: 30000 });

  const attemptedEntries = new Set<string>();
  const attemptedRecords: string[] = [];
  const emptyNotificationAttempts: string[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    const notificationsDialog = await openNotificationsDialog(page, notificationsButton);
    const contactEntries = notificationsDialog.locator('li a').filter({ hasText: /Demande de contact/i });

    const hasContactEntries = await waitForContactNotificationEntriesOrEmptyState(notificationsDialog, contactEntries);

    if (!hasContactEntries) {
      emptyNotificationAttempts.push(await summarizeNotificationsDialog(notificationsDialog, attempt + 1));
      await closeNotificationsDialog(page, notificationsDialog);
      await delay(notificationRetryDelayMs(attempt + 1));
      continue;
    }

    const count = await contactEntries.count();
    let target: { index: number; key: string } | null = null;
    for (let i = 0; i < count; i++) {
      const entry = contactEntries.nth(i);
      const text = normalizeInline((await entry.innerText().catch(() => '')).trim());
      const key = await notificationEntryKey(entry, text);
      if (expectedTextPattern.test(text) && !attemptedEntries.has(key)) {
        target = { index: i, key };
        break;
      }
    }

    if (!target) {
      for (let i = 0; i < count; i++) {
        const entry = contactEntries.nth(i);
        const text = normalizeInline((await entry.innerText().catch(() => '')).trim());
        const key = await notificationEntryKey(entry, text);
        if (!attemptedEntries.has(key)) {
          target = { index: i, key };
          break;
        }
      }
    }
    if (!target) break;

    attemptedEntries.add(target.key);
    await contactEntries.nth(target.index).click();

    const openedValidRecord = await waitForContactRequestRecordOpenResult(page, 15000);
    if (!openedValidRecord) continue;

    const openedRecord = contactRequestRecordKey(page.url());
    if (openedRecord) attemptedRecords.push(openedRecord);

    const expectedRecordTextVisible = !expectedRecordPattern || (await waitForExpectedRecordText(page, expectedRecordPattern));
    if (expectedRecordTextVisible) {
      return;
    }
  }

  throw new Error(
    expectedRecordPattern
      ? `Unable to open a valid "Message client" notification containing expected record text ${expectedRecordPattern}. Attempted records: ${attemptedRecords.join(', ') || 'none'}. Empty notification attempts: ${emptyNotificationAttempts.join(' | ') || 'none'}.`
      : `Unable to open a valid "Message client" record from notifications. Opened entries resolved to missing/unavailable records. Empty notification attempts: ${emptyNotificationAttempts.join(' | ') || 'none'}.`
  );
}

async function waitForContactNotificationEntriesOrEmptyState(
  notificationsDialog: Locator,
  contactEntries: Locator
): Promise<boolean> {
  const emptyState = notificationsDialog.getByText(
    /You don't have any notifications right now|Aucune notification|Vous n'avez aucune notification/i
  );

  let outcome: 'entries' | 'empty' | 'pending' = 'pending';
  await expect
    .poll(
      async () => {
        if (await anyVisible(contactEntries)) {
          outcome = 'entries';
          return true;
        }
        if (await anyVisible(emptyState)) {
          outcome = 'empty';
          return true;
        }
        outcome = 'pending';
        return false;
      },
      {
        timeout: 10000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for contact notification entries or an empty notification state.',
      }
    )
    .toBe(true);

  return outcome === 'entries';
}

// Uses stable notification targets instead of tray indexes because Salesforce reorders notification rows.
async function notificationEntryKey(entry: Locator, text: string): Promise<string> {
  const href = await readOptionalAttribute(entry, 'href', 'notification href');
  if (href?.trim()) return href.trim();

  const dataRecordId = await readOptionalAttribute(entry, 'data-recordid', 'notification data-recordid');
  if (dataRecordId?.trim()) return dataRecordId.trim();

  return text;
}

async function readOptionalAttribute(locator: Locator, attributeName: string, context: string): Promise<string | null> {
  try {
    return await locator.getAttribute(attributeName);
  } catch (error) {
    console.warn(`Failed to read optional ${context}; falling back to notification text key. Cause: ${String(error)}`);
    return null;
  }
}

function contactRequestRecordKey(url: string): string | null {
  return /\/lightning\/r\/ContactRequest\/([^/]+)\//i.exec(url)?.[1] ?? null;
}

async function waitForExpectedRecordText(page: Page, expectedRecordPattern: RegExp): Promise<boolean> {
  return pollAnyVisible(page.getByText(expectedRecordPattern).first(), {
    timeout: 10000,
    intervals: [250, 500, 1000, 2000],
    message: `Waiting for opened Message client record to contain expected text ${expectedRecordPattern}.`,
  });
}

// Opens notifications tray and waits for dialog render.
async function openNotificationsDialog(page: Page, notificationsButton: Locator): Promise<Locator> {
  await notificationsButton.click();
  const notificationsDialog = page.getByRole('dialog', { name: /Notifications/i }).first();
  await expect(notificationsDialog).toBeVisible({ timeout: 30000 });
  return notificationsDialog;
}

// Closes the notifications tray before retrying so Salesforce re-queries its notification panel.
async function closeNotificationsDialog(page: Page, notificationsDialog: Locator): Promise<void> {
  const closeButton = notificationsDialog.getByRole('button', { name: /Fermer les notifications|Close Notifications/i }).first();
  if (await closeButton.isVisible().catch(() => false)) {
    await closeButton.click();
  } else {
    await page.keyboard.press('Escape');
  }

  await waitUntilHidden(notificationsDialog, {
    timeout: 10000,
    intervals: [250, 500, 1000],
    message: 'Waiting for notifications dialog to close before retry.',
  });
}

// Captures concise context for empty notification retries without dumping full page content.
async function summarizeNotificationsDialog(notificationsDialog: Locator, attempt: number): Promise<string> {
  const text = normalizeInline((await notificationsDialog.innerText().catch(() => '')).trim());
  const summary = text.slice(0, 180) || '<empty dialog text>';
  return `attempt ${attempt}: ${summary}`;
}

function notificationRetryDelayMs(attempt: number): number {
  return Math.min(2000 + attempt * 1000, 10000);
}

// Returns true when a valid contact-request record is open, false when Salesforce shows record-not-found state.
async function waitForContactRequestRecordOpenResult(page: Page, timeout: number): Promise<boolean> {
  const messageClientHeading = page.getByText(/Message client/i);
  const detailsMarker = page.getByText(/^Objet$|^Description de la demande$/i);
  const missingRecordAlert = page.getByText(/Nous rencontrons un problème|enregistrement.*introuvable/i);
  const impossibleToLoadTab = page.getByRole('link', { name: /Impossible de charger/i });

  let outcome: 'valid' | 'invalid' | 'pending' = 'pending';
  await pollUntil(
    async (): Promise<boolean> => {
      if (await anyVisible(missingRecordAlert)) {
        outcome = 'invalid';
        return true;
      }

      const url = page.url();
      if (/\/lightning\/r\/ContactRequest\//i.test(url) && (await anyVisible(impossibleToLoadTab))) {
        outcome = 'invalid';
        return true;
      }

      if ((await anyVisible(messageClientHeading)) || (await anyVisible(detailsMarker))) {
        outcome = 'valid';
        return true;
      }
      outcome = 'pending';
      return false;
    },
    {
      timeout,
      intervals: [250, 500, 1000, 2000],
      message: 'Waiting for contact-request navigation outcome (valid record or missing-record alert).',
    }
  );

  return outcome === 'valid';
}

// Returns true when at least one matched locator instance is visible.
async function anyVisible(locator: Locator): Promise<boolean> {
  const count = await locator.count().catch(() => 0);
  for (let i = 0; i < count; i++) {
    if (await locator.nth(i).isVisible().catch(() => false)) return true;
  }
  return false;
}
// Performs verify field value as part of the workflow.
export async function verifyFieldValue(page: Page, label: string, expectedValue: string, rows: VerificationRow[]): Promise<void> {
  const labelPattern = new RegExp(escapeRegex(label), 'i');
  const expectedPattern = new RegExp(
    // Builds or transforms data for normalize inline.
    normalizeInline(expectedValue)
      .split(/\s+/)
      .map((token) => escapeRegex(token))
      .join('\\s+'),
    'i'
  );
  const scopedByLabelAndValue = page
    .locator('div, li, section, article')
    .filter({ has: page.getByText(labelPattern) })
    .filter({ has: page.getByText(expectedPattern) });

  const global = page.getByText(expectedPattern);
  let matched =
    (await pollAnyVisible(scopedByLabelAndValue, {
      timeout: 12000,
      intervals: [250, 500, 1000, 2000],
      message: `Waiting for "${label}" field to render with expected value.`,
    })) ||
    (await pollAnyVisible(global, {
      timeout: 5000,
      intervals: [250, 500, 1000],
      message: `Waiting for expected value of "${label}" to become visible globally.`,
    }));

  if (!matched && /enseigne/i.test(label)) {
    const storeLink = page.getByRole('link', { name: new RegExp(`^${escapeRegex(expectedValue)}$`, 'i') });
    matched = await pollAnyVisible(storeLink, {
      timeout: 5000,
      intervals: [250, 500, 1000],
      message: `Waiting for store link value of "${label}" to become visible.`,
    });
  }

  // Handles push verification row for the current workflow.
  pushVerificationRow(rows, label, expectedValue, matched, matched ? expectedValue : 'Not visible');
}
// Waits for wait for message client header ready to reach a stable state.
export async function waitForMessageClientHeaderReady(page: Page): Promise<void> {
  await expect(page.getByText(/^Enseigne$/i).first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(/^Pr(?:\u00E9|e)nom$/i).first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(/^Nom$/i).first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(/^Adresse Mail$/i).first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(/^T(?:\u00E9|e)l(?:\u00E9|e)phone$/i).first()).toBeVisible({ timeout: 30000 });
}
// Waits for wait for contact request details ready to reach a stable state.
export async function waitForContactRequestDetailsReady(page: Page): Promise<void> {
  const detailsGroup = page.getByRole('group', { name: /Contact Request Detail/i }).first();
  await expect(detailsGroup).toBeVisible({ timeout: 30000 });
  await expect(detailsGroup.getByText(/^Objet$/i).first()).toBeVisible({ timeout: 30000 });
  await expect(detailsGroup.getByText(/^Description de la demande$/i).first()).toBeVisible({ timeout: 30000 });
  await expect(detailsGroup.getByRole('button', { name: /Modifier Objet/i }).first()).toBeVisible({ timeout: 30000 });
  await expect(detailsGroup.getByRole('button', { name: /Modifier Description de la demande/i }).first()).toBeVisible({
    timeout: 30000,
  });
}
export async function clickAndMaybeCapturePopup(page: Page, clickAction: () => Promise<void>): Promise<Page> {
  const popupPromise = optionalOnTimeout('Popup wait failed while capturing optional Salesforce popup', () =>
    page.waitForEvent('popup', { timeout: 5000 })
  );
  await clickAction();
  const popup = await popupPromise;
  if (!popup) return page;
  await warnOnFailure(`Popup did not reach domcontentloaded after capture. URL: ${popup.url()}`, () =>
    popup.waitForLoadState('domcontentloaded')
  );
  return popup;
}

// Opens setup "User Detail" and returns popup page when Salesforce spawns a new tab.
export async function openCurrentUserDetail(page: Page): Promise<Page> {
  return clickAndMaybeCapturePopup(page, async () => {
    await page.getByRole('button', { name: /User Detail/i }).first().click();
  });
}

// Builds notification text pattern for contact-request entries.
export function contactRequestNotificationPattern(firstName: string, lastName: string): RegExp {
  return new RegExp(`${escapeRegex(lastName)}\\s+${escapeRegex(firstName)}\\s+vous\\s+a\\s+contact`, 'i');
}

// Waits until Message client record page content is visible.
export async function waitForMessageClientRecord(page: Page): Promise<void> {
  await expect(page.getByText(/Message client/i).first()).toBeVisible({ timeout: 30000 });
}
// Waits for wait for magasins landing to reach a stable state.
async function waitForMagasinsLanding(page: Page): Promise<void> {
  const heading = page.getByRole('heading', { name: /^Magasins$/i }).first();
  const listSearch = page
    .locator('input[placeholder*="Search this list"], input[placeholder*="Rechercher dans cette liste"]')
    .first();
  await expect
    .poll(
      async () => (await heading.isVisible().catch(() => false)) || (await listSearch.isVisible().catch(() => false)),
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for Magasins landing page heading or list search input to be visible.',
      }
    )
    .toBeTruthy();
}
// Performs click responsible user in store row as part of the workflow.
async function clickResponsibleUserInStoreRow(page: Page, storeName: string): Promise<string> {
  const responsableColumnIndex = await getColumnIndexByHeader(page, /Responsable/i).catch(() => -1);
  const storeLinkInRow = page.getByRole('link', { name: new RegExp(`^${escapeRegex(storeName)}$`, 'i') }).first();
  const storeRow = page.locator('[role="row"], tr').filter({ has: storeLinkInRow }).first();

  await expect(storeRow).toBeVisible({ timeout: 30000 });

  const rowCells = storeRow.locator('[role="gridcell"], [role="rowheader"], td, th');
  const cellCount = await rowCells.count().catch(() => 0);

  if (responsableColumnIndex >= 0 && responsableColumnIndex < cellCount) {
    const responsibleCellByIndex = rowCells.nth(responsableColumnIndex);
    const responsibleLinkByIndex = responsibleCellByIndex.getByRole('link').first();
    if (await responsibleLinkByIndex.isVisible({ timeout: 5000 }).catch(() => false)) {
      const name = normalizeInline((await responsibleLinkByIndex.innerText().catch(() => '')).trim()) || 'responsible user';
      await responsibleLinkByIndex.click({ timeout: 10000 });
      return name;
    }
  }

  const responsibleCellByLabel = rowCells.filter({ hasText: /Edit Responsable|Responsable|Owner/i }).first();
  const responsibleLinkByLabel = responsibleCellByLabel.getByRole('link').first();
  if (await responsibleLinkByLabel.isVisible({ timeout: 10000 }).catch(() => false)) {
    const name = normalizeInline((await responsibleLinkByLabel.innerText().catch(() => '')).trim()) || 'responsible user';
    await responsibleLinkByLabel.click({ timeout: 10000 });
    return name;
  }

  const rowText = normalizeInline((await storeRow.innerText().catch(() => '')).slice(0, 300));
  throw new Error(`Unable to locate Responsable user link for store "${storeName}". Row snippet: ${rowText}`);
}
// Retrieves get column index by header from the current context.
async function getColumnIndexByHeader(page: Page, headerPattern: RegExp): Promise<number> {
  const headers = page.locator('[role="columnheader"], th');
  const count = await headers.count().catch(() => 0);

  for (let i = 0; i < count; i++) {
    const text = normalizeInline((await headers.nth(i).innerText().catch(() => '')).trim());
    if (headerPattern.test(text)) return i;
  }

  throw new Error(`Unable to locate column header matching ${headerPattern}.`);
}
// Waits for wait for list ready to reach a stable state.
async function waitForListReady(page: Page): Promise<void> {
  const spinner = page.locator('.slds-spinner, [role="status"] .slds-spinner').first();
  await waitUntilHidden(spinner, {
    timeout: 10000,
    intervals: [200, 400, 800, 1200],
    message: 'Waiting for Salesforce list spinner to disappear.',
  });
}
// Handles push verification row for the current workflow.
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

