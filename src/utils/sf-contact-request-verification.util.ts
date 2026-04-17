import { expect, type BrowserContext, type Page } from '@playwright/test';
import { type VerificationRow } from './sf-registration-verification.util';
import { escapeRegex } from './random.util';
import { pollAnyVisible, waitUntilHidden } from './wait.util';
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
  const magasinsTab = page.locator('nav[aria-label="Global"] a[href*="/lightning/o/Magasin__c/home"]').first();
  await expect(magasinsTab).toBeVisible({ timeout: 30000 });
  await magasinsTab.click();
  await waitForMagasinsLanding(page);
}
// Performs switch to all list view as part of the workflow.
export async function switchToAllListView(page: Page): Promise<void> {
  const listViewSelector = page.getByRole('button', { name: 'Select a List View: Magasins' }).first();
  await expect(listViewSelector).toBeVisible({ timeout: 20000 });
  await listViewSelector.click();
  await page.getByText('Tous', { exact: true }).click();

  await waitForListReady(page);
}
// Performs open store responsible user as part of the workflow.
export async function openStoreResponsibleUser(page: Page, storeName: string): Promise<string> {
  const listSearch = page.getByRole('searchbox', { name: 'Search this list...' }).first();
  await expect(listSearch).toBeVisible({ timeout: 20000 });
  await listSearch.click();
  await listSearch.fill(storeName);
  await listSearch.press('Enter');
  await waitForListReady(page);

  const responsibleName = await clickResponsibleUserInStoreRow(page, storeName);
  await page.waitForURL(/\/lightning\/r\/User\//i, { timeout: 30000 }).catch(() => {});
  return responsibleName;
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
export async function openContactRequestFromNotifications(page: Page, expectedTextPattern: RegExp): Promise<void> {
  await waitForLightningShellReady(page);
  const notificationsButton = page.getByRole('button', { name: 'Notifications' }).first();
  await expect(notificationsButton).toBeVisible({ timeout: 30000 });
  await notificationsButton.click();

  const notificationsDialog = page.getByRole('dialog', { name: /Notifications/i }).first();
  await expect(notificationsDialog).toBeVisible({ timeout: 30000 });

  await expect
    .poll(async () => await notificationsDialog.locator('li a').count(), {
      timeout: 30000,
      intervals: [250, 500, 1000, 2000],
      message: 'Waiting for notification entries to render in the Notifications dialog.',
    })
    .toBeGreaterThan(0);

  const expectedEntry = notificationsDialog.locator('li a').filter({ hasText: expectedTextPattern }).first();
  if (await expectedEntry.isVisible().catch(() => false)) {
    await expectedEntry.click();
    return;
  }

  const firstContactEntry = notificationsDialog.locator('li a').filter({ hasText: /Demande de contact/i }).first();
  await expect(firstContactEntry).toBeVisible({ timeout: 30000 });
  await firstContactEntry.click();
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
  const popupPromise = page.waitForEvent('popup', { timeout: 5000 }).catch(() => null);
  await clickAction();
  const popup = await popupPromise;
  if (!popup) return page;
  await popup.waitForLoadState('domcontentloaded').catch(() => {});
  return popup;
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
      await responsibleLinkByIndex.click();
      return name;
    }
  }

  const responsibleCellByLabel = rowCells.filter({ hasText: /Edit Responsable|Responsable/i }).first();
  const responsibleLinkByLabel = responsibleCellByLabel.getByRole('link').first();
  if (await responsibleLinkByLabel.isVisible({ timeout: 10000 }).catch(() => false)) {
    const name = normalizeInline((await responsibleLinkByLabel.innerText().catch(() => '')).trim()) || 'responsible user';
    await responsibleLinkByLabel.click();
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
// Builds or transforms data for normalize inline.
function normalizeInline(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

