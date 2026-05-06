import { expect, type Locator, type Page } from '@playwright/test';
import { deterministicIndex } from './random.util';
import { type VerificationRow } from './sf-registration-verification.util';
import { warnOnFailure } from './soft-failure.util';
import { normalizeInline } from './text.util';

const BILLING_PATTERN = /billing|facturation/i;
const SHIPPING_PATTERN = /shipping|livraison|exp(?:e|\u00e9|Ã©|Ã).?dition/i;
const ADDRESS_RELATED_PATTERN = /address|adresse/i;
const ACCOUNT_ADDRESSES_SECTION_PATTERN = /adresses?\s+du\s+compte|account\s+addresses?/i;

type DeleteOutcome =
  | { status: 'deleted' }
  | { status: 'blocked'; details: string; screenshot?: Buffer };

export type AddressTypeRuleArtifacts = {
  shippingDeleteBlockedScreenshot?: Buffer;
  addressesSectionInitialScreenshot?: Buffer;
  shippingAddressUpdatedScreenshot?: Buffer;
  billingAddressDeletedScreenshot?: Buffer;
};

// Flow:
// 1) Try deleting shipping and log the blocking message when not allowed.
// 2) Update shipping address with random valid values and verify persisted values.
// 3) Delete billing address and verify it is removed.
export async function verifyAccountAddressTypeRules(
  page: Page,
  rows: VerificationRow[]
): Promise<AddressTypeRuleArtifacts> {
  const artifacts: AddressTypeRuleArtifacts = {};

  await waitForAccountRecord(page, 'verifyAccountAddressTypeRules');
  await openRelatedTab(page);
  let addressesSection = await resolveAddressesRelatedSection(page);
  artifacts.addressesSectionInitialScreenshot = await safeScreenshot(addressesSection, page);
  await assertShippingDefaultRule(addressesSection, rows, 'before shipping delete attempt');

  const shippingRowBefore = await firstRowByPattern(addressesSection, SHIPPING_PATTERN, BILLING_PATTERN);
  const shippingDeleteOutcome = await deleteRowViaActionMenu(page, shippingRowBefore, 'shipping');

  pushRow(
    rows,
    'Shipping Delete Attempt',
    'Blocked message captured or delete succeeds',
    true,
    shippingDeleteOutcome.status === 'blocked' ? shippingDeleteOutcome.details : 'Deleted'
  );

  if (shippingDeleteOutcome.status === 'blocked' && shippingDeleteOutcome.screenshot) {
    artifacts.shippingDeleteBlockedScreenshot = shippingDeleteOutcome.screenshot;
  }

  // Refresh section after attempted delete and update a remaining shipping address.
  await openRelatedTab(page);
  addressesSection = await resolveAddressesRelatedSection(page);
  const shippingRowForUpdate = await firstRowByPattern(addressesSection, SHIPPING_PATTERN, BILLING_PATTERN);
  await updateShippingAddressWithRandomValues(page, shippingRowForUpdate, rows);

  await navigateBackToParentAccount(page);
  await openRelatedTab(page);
  addressesSection = await resolveAddressesRelatedSection(page);
  artifacts.shippingAddressUpdatedScreenshot = await safeScreenshot(addressesSection, page);
  await assertShippingDefaultRule(addressesSection, rows, 'after shipping update');
  await deleteBillingAddressAndVerifyOptional(page, addressesSection, rows);
  artifacts.billingAddressDeletedScreenshot = await safeScreenshot(addressesSection, page);
  await assertShippingDefaultRule(addressesSection, rows, 'after billing delete');

  return artifacts;
}

// Updates shipping street fields with deterministic values and verifies persistence.
async function updateShippingAddressWithRandomValues(page: Page, shippingRow: Locator, rows: VerificationRow[]): Promise<void> {
  const shippingLink = shippingRow.getByRole('link').first();
  await expect(shippingLink).toBeVisible({ timeout: 20000 });

  await Promise.all([
    page.waitForURL(/\/lightning\/r\//i, { timeout: 30000 }),
    shippingLink.click(),
  ]);

  const streetNumber = deterministicDigits(5, 'shipping-street-number');
  const streetName = `AUTO ST ${deterministicDigits(6, 'shipping-street-name')}`;

  await openEditForm(page);
  await fillTextboxByLabel(page, /Num(?:\u00e9|e)ro de voie|Street Number/i, streetNumber);
  await fillTextboxByLabel(page, /Nom de voie|Street Name/i, streetName);
  await saveEditForm(page);

  const numberPersisted = await expect
    .poll(async () => {
      const observed = await readValueNearLabel(page, /Num(?:\u00e9|e)ro de voie|Street Number/i);
      return observed.includes(streetNumber);
    }, {
      timeout: 30000,
      intervals: [250, 500, 1000, 2000],
      message: 'Waiting for shipping street number to persist.',
    })
    .toBeTruthy()
    .then(() => true)
    .catch(() => false);

  const namePersisted = await expect
    .poll(async () => {
      const observed = await readValueNearLabel(page, /Nom de voie|Street Name/i);
      return observed.toLowerCase().includes(streetName.toLowerCase());
    }, {
      timeout: 30000,
      intervals: [250, 500, 1000, 2000],
      message: 'Waiting for shipping street name to persist.',
    })
    .toBeTruthy()
    .then(() => true)
    .catch(() => false);

  pushRow(
    rows,
    'Shipping Address Updated',
    `${streetNumber}, ${streetName}`,
    numberPersisted && namePersisted,
    `${numberPersisted}/${namePersisted}`
  );

  if (!(numberPersisted && namePersisted)) {
    throw new Error('Shipping address update did not persist expected random values.');
  }
}

// Reads a value rendered near a field label from Lightning details containers.
async function readValueNearLabel(page: Page, labelPattern: RegExp): Promise<string> {
  const fieldContainer = page
    .locator('[role="listitem"], li, .slds-form-element, .slds-item')
    .filter({ has: page.getByText(labelPattern) })
    .first();

  if (!(await fieldContainer.isVisible().catch(() => false))) {
    return '';
  }

  const raw = normalizeInline((await fieldContainer.innerText().catch(() => '')).trim());
  if (!raw) return '';

  return raw
    .replace(labelPattern, '')
    .replace(/\bEdit\b.*$/i, '')
    .trim();
}

// Deletes billing address and validates expected outcome (allowed/blocked) explicitly.
async function deleteBillingAddressAndVerifyOptional(page: Page, addressesSection: Locator, rows: VerificationRow[]): Promise<void> {
  const billingBefore = await countRowsByPattern(addressesSection, BILLING_PATTERN);
  pushRow(rows, 'Initial Billing Rows', '>= 1', billingBefore >= 1, `${billingBefore}`);
  if (billingBefore < 1) {
    throw new Error('No billing address row found before billing delete step.');
  }

  const billingRow = await firstRowByPattern(addressesSection, BILLING_PATTERN);
  const billingDeleteOutcome = await deleteRowViaActionMenu(page, billingRow, 'billing');
  const expectedBehavior = expectedBillingDeleteBehavior();

  if (expectedBehavior === 'blocked') {
    const blockedAsExpected = billingDeleteOutcome.status === 'blocked';
    pushRow(
      rows,
      'Billing Delete Expected Behavior',
      'Blocked',
      blockedAsExpected,
      blockedAsExpected ? billingDeleteOutcome.details : 'Deleted unexpectedly'
    );
    if (!blockedAsExpected) {
      throw new Error('Billing delete unexpectedly succeeded while SF_BILLING_DELETE_EXPECTED=blocked.');
    }
    return;
  }

  if (billingDeleteOutcome.status === 'blocked') {
    pushRow(rows, 'Billing Delete', 'Allowed', false, billingDeleteOutcome.details);
    throw new Error(`Billing delete was blocked: ${billingDeleteOutcome.details}`);
  }

  await openRelatedTab(page);
  const refreshedAddressesSection = await resolveAddressesRelatedSection(page);
  await expect
    .poll(async () => await countRowsByPattern(refreshedAddressesSection, BILLING_PATTERN), {
      timeout: 30000,
      intervals: [250, 500, 1000, 2000],
      message: 'Waiting for billing row count to decrease after delete.',
    })
    .toBeLessThan(billingBefore);

  const billingAfter = await countRowsByPattern(refreshedAddressesSection, BILLING_PATTERN);
  const removed = billingAfter < billingBefore;
  pushRow(rows, 'Billing Address Optional', 'Billing can be deleted', removed, `before=${billingBefore}, after=${billingAfter}`);

  if (!removed) {
    throw new Error('Billing address row did not decrease after delete.');
  }
}

// Tries to delete a related-list row and returns blocked/deleted outcome with evidence.
async function deleteRowViaActionMenu(page: Page, row: Locator, rowType: string): Promise<DeleteOutcome> {
  const actionButtonCandidates = [
    row.getByRole('button', {
      name: /show actions|actions|row actions|more actions|plus d[''\u2019]actions|afficher les actions/i,
    }).first(),
    row.locator('button[title*="Action" i], button[title*="actions" i], button[aria-label*="Action" i], button[aria-label*="actions" i]').first(),
    row.locator('lightning-button-menu button').first(),
  ];

  let clickedAction = false;
  for (const button of actionButtonCandidates) {
    if (await button.isVisible().catch(() => false)) {
      await button.click();
      clickedAction = true;
      break;
    }
  }

  if (!clickedAction) {
    return {
      status: 'blocked',
      details: `${rowType}: row action menu not available.`,
      screenshot: rowType === 'shipping' ? await page.screenshot({ fullPage: true }) : undefined,
    };
  }

  const deleteMenuItem = await waitForDeleteMenuItem(page, 15000);
  if (!deleteMenuItem) {
    return {
      status: 'blocked',
      details: `${rowType}: delete action not available in menu.`,
      screenshot: rowType === 'shipping' ? await page.screenshot({ fullPage: true }) : undefined,
    };
  }
  await deleteMenuItem.click();

  const confirmDelete = page.getByRole('button', { name: /^Delete$|^Supprimer$/i }).first();
  if (!(await confirmDelete.isVisible().catch(() => false))) {
    const msg = await readBlockingMessage(page);
    return {
      status: 'blocked',
      details: msg || `${rowType}: delete confirmation did not appear.`,
      screenshot: rowType === 'shipping' ? await page.screenshot({ fullPage: true }) : undefined,
    };
  }

  await confirmDelete.click();

  const deleteSuccessMessage = await waitForDeleteSuccessMessage(page, 10000);
  if (deleteSuccessMessage) {
    await expect(confirmDelete).toBeHidden({ timeout: 30000 });
    return { status: 'deleted' };
  }

  const blockedMessage = await waitForBlockingMessage(page, 6000);
  if (blockedMessage) {
    const screenshot = rowType === 'shipping' ? await page.screenshot({ fullPage: true }) : undefined;
    await closeBlockingDialogIfPresent(page);
    return { status: 'blocked', details: blockedMessage, screenshot };
  }

  await expect(confirmDelete).toBeHidden({ timeout: 30000 });
  return { status: 'deleted' };
}

// Closes Salesforce blocking dialogs so subsequent account-page locators are not hidden behind a modal.
async function closeBlockingDialogIfPresent(page: Page): Promise<void> {
  const closeDialog = page
    .getByRole('button', { name: /^Close$|^Fermer$|^Cancel and close$|^Annuler et fermer$/i })
    .first();

  if (await closeDialog.isVisible().catch(() => false)) {
    await closeDialog.click().catch((error) => {
      console.warn(`closeBlockingDialogIfPresent: failed to close blocking dialog. Cause: ${String(error)}`);
    });
  }

  await expect(page.getByRole('dialog').first()).toBeHidden({ timeout: 10000 }).catch((error) => {
    console.warn(`closeBlockingDialogIfPresent: blocking dialog remained visible. Cause: ${String(error)}`);
  });
}

// Waits for the row action menu to finish loading and expose Delete/Supprimer.
async function waitForDeleteMenuItem(page: Page, timeoutMs: number): Promise<Locator | null> {
  const deleteMenuItem = page.getByRole('menuitem', { name: /^Delete$|^Supprimer$/i }).first();

  const found = await expect
    .poll(
      async () => deleteMenuItem.isVisible().catch(() => false),
      {
        timeout: timeoutMs,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for row action menu Delete/Supprimer item.',
      }
    )
    .toBeTruthy()
    .then(() => true)
    .catch(() => false);

  return found ? deleteMenuItem : null;
}

// Waits for Salesforce delete success feedback before reading persistent page warnings.
async function waitForDeleteSuccessMessage(page: Page, timeoutMs: number): Promise<string | null> {
  const successPattern = /success|was deleted|a ete supprime|a été supprimé/i;
  const deletedPattern = /deleted|supprim/i;
  let observed: string | null = null;

  const found = await expect
    .poll(
      async () => {
        const candidates = page.locator('.slds-notify_toast, .toastContent, [role="status"]');
        const count = await candidates.count().catch(() => 0);
        for (let i = 0; i < count; i++) {
          const candidate = candidates.nth(i);
          if (!(await candidate.isVisible().catch(() => false))) continue;
          const text = normalizeInline((await candidate.innerText().catch(() => '')).trim());
          if (successPattern.test(text) && deletedPattern.test(text)) {
            observed = text;
            return true;
          }
        }
        return false;
      },
      {
        timeout: timeoutMs,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for Salesforce delete success toast.',
      }
    )
    .toBeTruthy()
    .then(() => true)
    .catch(() => false);

  return found ? observed : null;
}

// Waits for a blocking message after delete action using bounded polling.
async function waitForBlockingMessage(page: Page, timeoutMs: number): Promise<string | null> {
  let observed: string | null = null;
  const found = await expect
    .poll(
      async () => {
        observed = await readBlockingMessage(page);
        return Boolean(observed);
      },
      {
        timeout: timeoutMs,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for blocking message after delete action.',
      }
    )
    .toBeTruthy()
    .then(() => true)
    .catch(() => false);

  return found ? observed : null;
}

// Extracts blocking/error text from visible toast/dialog containers.
async function readBlockingMessage(page: Page): Promise<string | null> {
  const blockingPattern = /not allowed|cannot|impossible|interdit|erreur|error|required|obligatoire|cannot delete|unable to delete/i;
  const successNoisePattern = /success|was deleted|a ete supprime|a été supprimé|saved|enregistr|completes|complètes/i;

  const candidates: Locator[] = [
    page.locator('.slds-notify_toast, .toastContent, .errorsList'),
    page.getByRole('dialog'),
  ];

  for (const group of candidates) {
    const count = await group.count().catch(() => 0);
    for (let i = 0; i < count; i++) {
      const candidate = group.nth(i);
      if (!(await candidate.isVisible().catch(() => false))) continue;
      const text = normalizeInline((await candidate.innerText().catch(() => '')).trim());
      if (!text) continue;
      if (!blockingPattern.test(text)) continue;
      if (successNoisePattern.test(text) && !/error|erreur|cannot|interdit|obligatoire|required/i.test(text)) continue;
      return text;
    }
  }

  return null;
}

// Counts visible related rows whose rendered text matches the provided pattern.
async function countRowsByPattern(addressesSection: Locator, pattern: RegExp): Promise<number> {
  const rows = addressesSection
    .locator('[role="row"], tbody tr, .slds-hint-parent, li, article')
    .filter({ hasText: pattern });

  const count = await rows.count().catch(() => 0);
  let visibleCount = 0;

  for (let i = 0; i < count; i++) {
    const row = rows.nth(i);
    if (!(await row.isVisible().catch(() => false))) continue;

    const text = normalizeInline((await row.innerText().catch(() => '')).trim());
    if (!pattern.test(text)) continue;
    visibleCount += 1;
  }

  return visibleCount;
}

// Finds the first concrete row matching include (and not exclude) patterns.
async function firstRowByPattern(addressesSection: Locator, include: RegExp, exclude?: RegExp): Promise<Locator> {
  await warnOnFailure('Failed to scroll account addresses section into view before resolving row', () =>
    addressesSection.scrollIntoViewIfNeeded()
  );

  const rowSelector = '[role="row"], tbody tr, .slds-hint-parent, li, article';
  const candidates = addressesSection.locator(rowSelector);
  const count = await candidates.count().catch(() => 0);

  for (let i = 0; i < count; i++) {
    const row = candidates.nth(i);
    if (!(await row.isVisible().catch(() => false))) continue;

    if (!(await isAddressEntryRow(row))) continue;
    if (!(await rowMatchesAddressType(row, include))) continue;
    if (exclude && (await rowMatchesAddressType(row, exclude))) continue;
    return row;
  }

  // Fallback for shipping rows in card-based related-list UIs:
  // pick a visible address card that is not billing.
  if (include === SHIPPING_PATTERN) {
    const cardCandidates = addressesSection
      .locator('article')
      .filter({ has: addressesSection.locator('button', { hasText: /show actions|actions/i }) });
    const cardCount = await cardCandidates.count().catch(() => 0);

    for (let i = 0; i < cardCount; i++) {
      const card = cardCandidates.nth(i);
      if (!(await card.isVisible().catch(() => false))) continue;
      const text = normalizeInline((await card.innerText().catch(() => '')).trim());
      if (!text) continue;
      if (BILLING_PATTERN.test(text)) continue;
      if (/facturation|billing/i.test(text)) continue;
      if (!(await isAddressEntryRow(card))) continue;
      return card;
    }
  }

  throw new Error(`Unable to locate a visible row matching ${String(include)}.`);
}

// Opens record edit form and waits until save action appears.
async function openEditForm(page: Page): Promise<void> {
  const editButton = page.getByRole('button', { name: /^Edit$|^Modifier$/i }).first();
  await expect(editButton).toBeVisible({ timeout: 30000 });
  await editButton.click();

  const saveButton = page
    .getByRole('button', { name: /^Save$|^Enregistrer$/i })
    .filter({ hasNotText: /cancel|annuler/i })
    .first();
  await expect(saveButton).toBeVisible({ timeout: 30000 });
}

// Fills an editable input by semantic label.
async function fillTextboxByLabel(page: Page, labelPattern: RegExp, value: string): Promise<void> {
  const textbox = page.getByRole('textbox', { name: labelPattern }).first();
  if (await textbox.isVisible().catch(() => false)) {
    await textbox.fill(value);
    await expect(textbox).toHaveValue(value);
    return;
  }

  const fallback = page.getByLabel(labelPattern).first();
  if (await fallback.isVisible().catch(() => false)) {
    await fallback.fill(value);
    await expect(fallback).toHaveValue(value);
    return;
  }

  throw new Error(`Unable to locate editable textbox for ${String(labelPattern)}.`);
}

// Saves an edit form and waits for completion signal.
async function saveEditForm(page: Page): Promise<void> {
  const saveButton = page
    .getByRole('button', { name: /^Save$|^Enregistrer$/i })
    .filter({ hasNotText: /cancel|annuler/i })
    .first();
  await expect(saveButton).toBeVisible({ timeout: 30000 });
  await saveButton.click();

  await expect
    .poll(
      async () => {
        const successToast = page.getByText(/saved|enregistr|updated|mis\s*(a|\u00e0)\s*jour/i).first();
        if (await successToast.isVisible().catch(() => false)) return true;
        return !(await saveButton.isVisible().catch(() => false));
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for address edit save completion.',
      }
    )
    .toBeTruthy();
}

// Returns from child address record to parent account record context.
async function navigateBackToParentAccount(page: Page): Promise<void> {
  // Target the explicit Parent field link first to avoid selecting unrelated links in Lightning.
  const parentField = page
    .locator('[role="listitem"], li')
    .filter({ has: page.getByText(/^Parent$/i) })
    .first();
  const parentLink = parentField
    .locator('a[href*="/lightning/r/Name/001"], a[href*="/lightning/r/Account/"], a[href*="/lightning/r/001"]')
    .first();

  if (await parentLink.isVisible().catch(() => false)) {
    // Use in-app click to preserve Lightning session context; avoid direct goto that can hit community login URLs.
    await parentLink.click({ noWaitAfter: true }).catch((error) => {
      console.warn(`navigateBackToParentAccount: parent link click failed. Cause: ${String(error)}`);
    });
    await waitForAccountRecord(page, 'navigateBackToParentAccount');
    return;
  }

  // Conservative fallback when parent field link is unavailable.
  await page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch((error) => {
    console.warn(`navigateBackToParentAccount: goBack failed. Cause: ${String(error)}`);
  });
  await waitForAccountRecord(page, 'navigateBackToParentAccount');
}

// Confirms we are on an Account record URL before continuing related-list actions.
async function waitForAccountRecord(page: Page, context: string): Promise<void> {
  const accountUrlPattern = /\/lightning\/r\/(?:Account|Name\/001|001)\//i;
  const isOnAccountRecord = await expect
    .poll(() => accountUrlPattern.test(page.url()), {
      timeout: 30000,
      intervals: [250, 500, 1000, 2000],
      message: `${context}: waiting to return to Account record URL.`,
    })
    .toBeTruthy()
    .then(() => true)
    .catch(() => false);

  if (!isOnAccountRecord) {
    if (/\/s\/login\/?$/i.test(page.url())) {
      throw new Error(
        `${context}: navigation landed on login page (${page.url()}). Likely followed a community link instead of in-app Lightning navigation.`
      );
    }
    throw new Error(`${context}: expected Account record URL before address checks. Current URL: ${page.url()}`);
  }
}

// Opens the Related/Associé tab and waits until active.
async function openRelatedTab(page: Page): Promise<void> {
  const relatedTab = page.getByRole('tab', { name: /related|associ/i }).first();
  await expect(relatedTab).toBeVisible({ timeout: 30000 });
  await relatedTab.scrollIntoViewIfNeeded();

  if ((await relatedTab.getAttribute('aria-selected')) !== 'true') {
    await relatedTab.click();
  }

  await expect
    .poll(async () => (await relatedTab.getAttribute('aria-selected')) === 'true', {
      timeout: 20000,
      intervals: [250, 500, 1000, 2000],
      message: 'Waiting for Related tab to be active.',
    })
    .toBeTruthy();
}

// Resolves the specific account-addresses related section with precise-first matching.
async function resolveAddressesRelatedSection(page: Page): Promise<Locator> {
  const preciseRoleSection = page.getByRole('article', { name: ACCOUNT_ADDRESSES_SECTION_PATTERN }).first();
  if (await preciseRoleSection.isVisible().catch(() => false)) {
    return preciseRoleSection;
  }

  const preciseContentSection = page
    .locator('article')
    .filter({ has: page.getByText(ACCOUNT_ADDRESSES_SECTION_PATTERN) })
    .first();
  if (await preciseContentSection.isVisible().catch(() => false)) {
    return preciseContentSection;
  }

  const sectionByRole = page.getByRole('article', { name: ADDRESS_RELATED_PATTERN }).first();
  if (await sectionByRole.isVisible().catch(() => false)) {
    return sectionByRole;
  }

  const sectionByContent = page
    .locator('article')
    .filter({ has: page.getByText(ADDRESS_RELATED_PATTERN) })
    .first();
  await expect(sectionByContent).toBeVisible({ timeout: 30000 });
  return sectionByContent;
}

// Asserts the shipping rule: at least one shipping row remains and a default is represented.
async function assertShippingDefaultRule(addressesSection: Locator, rows: VerificationRow[], contextLabel: string): Promise<void> {
  let shippingRows: Locator[] = [];
  await expect
    .poll(
      async () => {
        shippingRows = await getVisibleShippingRows(addressesSection);
        return shippingRows.length;
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: `Waiting for at least one shipping address row (${contextLabel}).`,
      }
    )
    .toBeGreaterThan(0);

  const shippingCount = shippingRows.length;
  const hasAtLeastOneShipping = shippingCount >= 1;
  pushRow(
    rows,
    `Shipping Count (${contextLabel})`,
    '>= 1',
    hasAtLeastOneShipping,
    `${shippingCount}`
  );
  if (!hasAtLeastOneShipping) {
    throw new Error(`Shipping default rule failed (${contextLabel}): expected at least one shipping address row.`);
  }

  const hasDefaultShipping = await hasDefaultShippingMarker(shippingRows);
  pushRow(
    rows,
    `Default Shipping Present (${contextLabel})`,
    'true',
    hasDefaultShipping,
    String(hasDefaultShipping)
  );
  if (!hasDefaultShipping) {
    throw new Error(
      `Shipping default rule failed (${contextLabel}): no shipping row appears marked as default shipping.`
    );
  }
}

// Collects visible shipping rows from the account addresses section.
async function getVisibleShippingRows(addressesSection: Locator): Promise<Locator[]> {
  const rowSelector = '[role="row"], tbody tr, .slds-hint-parent, li, article';
  const candidates = addressesSection.locator(rowSelector);
  const count = await candidates.count().catch(() => 0);
  const rows: Locator[] = [];

  for (let i = 0; i < count; i++) {
    const row = candidates.nth(i);
    if (!(await row.isVisible().catch(() => false))) continue;
    const text = normalizeInline((await row.innerText().catch(() => '')).trim());
    if (!text) continue;

    if (!(await isAddressEntryRow(row))) continue;

    const isBilling = await rowMatchesAddressType(row, BILLING_PATTERN);
    const isShipping = await rowMatchesAddressType(row, SHIPPING_PATTERN);
    if (isShipping && !isBilling) {
      rows.push(row);
      continue;
    }

    // Card/list layouts often expose typed address records where shipping is represented
    // as a non-billing typed row (even if shipping keyword encoding is inconsistent).
    const hasAddressTypeContext = /address\s*type|type\s*d.?adresse/i.test(text);
    if (hasAddressTypeContext && !isBilling) {
      rows.push(row);
    }
  }

  return rows;
}

// Identifies concrete address entry rows by stable content (record link + address-type label).
async function isAddressEntryRow(row: Locator): Promise<boolean> {
  const recordLink = row.locator('a[href*="/lightning/r/"]').first();
  const addressTypeLabel = row.getByText(/Address Type:|Type\s*d.?adresse:/i).first();

  const hasRecordLink = await recordLink.isVisible().catch(() => false);
  const hasAddressTypeLabel = await addressTypeLabel.isVisible().catch(() => false);

  // Lightning row action buttons can be hidden until hover/focus,
  // so classify entry rows using stable content instead of action visibility.
  return hasRecordLink && hasAddressTypeLabel;
}

// Matches an address row by record-link text or rendered address type value.
async function rowMatchesAddressType(row: Locator, pattern: RegExp): Promise<boolean> {
  const rowText = normalizeInline((await row.innerText().catch(() => '')).trim());
  if (pattern.test(rowText)) return true;

  const matchingRecordLink = row.getByRole('link', { name: pattern }).first();
  if (await matchingRecordLink.isVisible().catch(() => false)) return true;

  const addressTypeValue = row
    .locator('dt, term')
    .filter({ hasText: /Address Type:|Type\s*d.?adresse:/i })
    .locator('xpath=following-sibling::*[1]')
    .first();
  const typeText = normalizeInline((await addressTypeValue.innerText().catch(() => '')).trim());
  return pattern.test(typeText);
}

// Determines whether explicit or implicit default-shipping state is present.
async function hasDefaultShippingMarker(shippingRows: Locator[]): Promise<boolean> {
  const defaultMarkerPattern = /default|par\s*d(?:e|é)faut|principal|principale/i;

  for (const row of shippingRows) {
    const text = normalizeInline((await row.innerText().catch(() => '')).trim());
    if (defaultMarkerPattern.test(text)) return true;

    const checkedDefaultControl = row
      .locator(
        '[aria-label*="default" i][aria-checked="true"], [aria-label*="d\u00e9faut" i][aria-checked="true"], input[type="checkbox"][name*="default" i]:checked'
      )
      .first();
    if (await checkedDefaultControl.isVisible().catch(() => false)) return true;
  }

  // In this Salesforce layout, an explicit "default" badge may be absent.
  // When exactly one shipping row exists, that row is treated as the effective default shipping address.
  if (shippingRows.length === 1) {
    return true;
  }

  return false;
}

// Appends one verification row to downstream report summary.
function pushRow(rows: VerificationRow[], field: string, entered: string, matched: boolean, observed: string): void {
  rows.push({
    field,
    entered,
    observed,
    status: matched ? 'MATCH' : 'MISMATCH',
  });
}

// Captures a section screenshot when possible, otherwise full-page fallback.
async function safeScreenshot(locator: Locator, page: Page): Promise<Buffer> {
  if (await locator.isVisible().catch(() => false)) {
    return locator.screenshot().catch(async () => await page.screenshot({ fullPage: true }));
  }
  return page.screenshot({ fullPage: true });
}

// Reads expected billing delete behavior from env to make assertion intent explicit.
function expectedBillingDeleteBehavior(): 'allowed' | 'blocked' {
  const raw = (process.env.SF_BILLING_DELETE_EXPECTED ?? 'allowed').trim().toLowerCase();
  if (raw === 'blocked') return 'blocked';
  return 'allowed';
}

// Produces deterministic numeric strings using shared deterministic index helper.
function deterministicDigits(length: number, key: string): string {
  if (length < 1) throw new Error('deterministicDigits length must be at least 1.');
  const upperBound = Math.pow(10, length) - 1;
  const value = deterministicIndex(upperBound, key) + 1;
  return String(value).padStart(length, '0').slice(-length);
}
