import { expect, type Locator, type Page } from '@playwright/test';
import { clickLoginAsCurrentUserRecord, waitForLoginAsSession } from './sf-login-as.util';
import {
  clickAndMaybeCapturePopup,
  openMagasinsTab,
  switchToAllListView,
  waitForLightningShellReady,
} from './sf-contact-request-verification.util';
import { closeAppLauncherIfOpen, gotoWithAbortRecovery } from './sf-registration-verification.util';
import { escapeRegex } from './random.util';
import { normalizeInline } from './text.util';
import { warnOnFailure } from './soft-failure.util';
import { delay } from './wait.util';

export type RestrictiveBuyerActivationInput = {
  storeName: string;
  accountRecordUrl: string;
};

export type RestrictiveStoreUserAccountSessionResult = {
  employeeName: string;
  sfPage: Page;
  restrictifCreationClientScreenshot: Buffer;
};

export type RestrictiveBuyerActivationResult = RestrictiveStoreUserAccountSessionResult & {
  beforeActivationScreenshot: Buffer;
};

export type RestrictiveRejectionResult = RestrictiveStoreUserAccountSessionResult & {
  beforeRejectScreenshot: Buffer;
  afterRejectSaveScreenshot: Buffer;
  afterRejectScreenshot: Buffer;
};

export type RestrictiveStoreDeliveryContactResult = {
  employeeName: string;
  restrictifCreationClientScreenshot: Buffer;
  contactsScreenshot: Buffer;
};

// Opens account context as the single store employee flagged to receive delivery emails.
export async function openAccountAsStoreDeliveryUser(
  page: Page,
  input: RestrictiveBuyerActivationInput
): Promise<RestrictiveStoreUserAccountSessionResult> {
  await openMagasinsTab(page);
  await switchToAllListView(page);
  await openStoreByName(page, input.storeName);
  const { employeeName, restrictifCreationClientScreenshot } = await openRelatedEmployeeWithDeliveryEmailsEnabled(page);

  let sfPage = await clickAndMaybeCapturePopup(page, async () => {
    await page.getByRole('button', { name: /User Detail/i }).first().click();
  });
  sfPage = await clickLoginAsCurrentUserRecord(sfPage);
  sfPage = await waitForLoginAsSession(sfPage, 60000);
  if (/salesforce-setup\.com|\/lightning\/setup\/|\/visualforce\/recsession/i.test(sfPage.url())) {
    await gotoWithAbortRecovery(sfPage, input.accountRecordUrl);
  }
  await waitForLightningShellReady(sfPage);

  await assertLoggedInAs(sfPage, employeeName);
  await gotoWithAbortRecovery(sfPage, input.accountRecordUrl);
  await closeAppLauncherIfOpen(sfPage);

  return { employeeName, sfPage, restrictifCreationClientScreenshot };
}

// Runs restrictive flow and captures pre-activation screenshot before clicking buyer activation.
export async function activateBuyerAsStoreDeliveryUser(
  page: Page,
  input: RestrictiveBuyerActivationInput
): Promise<RestrictiveBuyerActivationResult> {
  const session = await openAccountAsStoreDeliveryUser(page, input);
  const activateBuyer = session.sfPage.getByRole('button', { name: /Activer en tant qu['’]acheteur/i }).first();
  await expect(activateBuyer).toBeVisible({ timeout: 30000 });

  const beforeActivationScreenshot = await session.sfPage.screenshot({ fullPage: true });
  await activateBuyer.click();
  await waitForBuyerActivationMessageAndContinue(session.sfPage);

  return { ...session, beforeActivationScreenshot };
}

// Runs restrictive flow, saves "Demande refusée", then captures both immediate and top-section screenshots.
export async function rejectAccountAsStoreDeliveryUser(
  page: Page,
  input: RestrictiveBuyerActivationInput
): Promise<RestrictiveRejectionResult> {
  const session = await openAccountAsStoreDeliveryUser(page, input);
  await prepareAccountHeaderScreenshot(session.sfPage);
  await session.sfPage.evaluate(() => window.scrollTo(0, 0));
  const beforeRejectScreenshot = await session.sfPage.screenshot();

  const afterRejectSaveScreenshot = await setDemandeRefuseeAndSave(session.sfPage);

  await prepareAccountHeaderScreenshot(session.sfPage);
  await session.sfPage.evaluate(() => window.scrollTo(0, 0));
  const afterRejectScreenshot = await session.sfPage.screenshot();

  return { ...session, beforeRejectScreenshot, afterRejectSaveScreenshot, afterRejectScreenshot };
}

// Opens store record from Magasins list using exact store-name match.
export async function openStoreByName(page: Page, storeName: string): Promise<void> {
  const listSearch = page.getByRole('searchbox', { name: /Search this list|Rechercher dans cette liste/i }).first();
  await expect(listSearch).toBeVisible({ timeout: 20000 });
  await listSearch.fill(storeName);
  await listSearch.press('Enter');

  const storeLink = page.getByRole('link', { name: new RegExp(`^${escapeRegex(storeName)}$`, 'i') }).first();
  await expect(storeLink).toBeVisible({ timeout: 30000 });
  await storeLink.click();
  await waitForUrlIfPossible(page, /\/lightning\/r\/Magasin__c\//i, 30000, 'openStoreByName');
}

// Verifies the restrictive store has a visible delivery-email contact user without entering login-as mode.
export async function verifyStoreDeliveryContactUserVisible(
  page: Page,
  storeName: string
): Promise<RestrictiveStoreDeliveryContactResult> {
  await openMagasinsTab(page);
  await switchToAllListView(page);
  await openStoreByName(page, storeName);

  const restrictifCreationClientScreenshot = await assertRestrictifCreationClientChecked(page);
  await ensureRelatedTabActive(page);
  const contactsGrid = await waitForRelatedContactsGrid(page);
  const { employeeName, row } = await findUniqueDeliveryEmailEmployee(contactsGrid);
  await row.scrollIntoViewIfNeeded();
  const contactsScreenshot = await row.screenshot().catch(async () => contactsGrid.screenshot());

  return { employeeName, restrictifCreationClientScreenshot, contactsScreenshot };
}

// Opens the unique employee row where "Recevoir emails de livraison" is checked.
export async function openRelatedEmployeeWithDeliveryEmailsEnabled(
  page: Page
): Promise<{ employeeName: string; restrictifCreationClientScreenshot: Buffer }> {
  const restrictifCreationClientScreenshot = await assertRestrictifCreationClientChecked(page);
  await ensureRelatedTabActive(page);
  const contactsGrid = await waitForRelatedContactsGrid(page);
  const { employeeName, row } = await findUniqueDeliveryEmailEmployee(contactsGrid);
  const employeeColumnIndex = await getColumnIndexByHeader(contactsGrid, /Employ/i);
  await row
    .locator('[role="gridcell"], [role="rowheader"], td, th')
    .nth(employeeColumnIndex)
    .getByRole('link')
    .first()
    .click();

  await waitForUrlIfPossible(page, /\/lightning\/r\/User\//i, 30000, 'openRelatedEmployeeWithDeliveryEmailsEnabled');
  return { employeeName, restrictifCreationClientScreenshot };
}

// Scrolls on Magasin details page and asserts "Restrictif - Création client" is checked before opening Related tab.
async function assertRestrictifCreationClientChecked(page: Page): Promise<Buffer> {
  const fieldLabel = /Restrictif\s*-\s*Cr(?:\u00e9|e)ation client/i;
  const labelText = page.getByText(fieldLabel).first();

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
        message: 'Waiting for "Restrictif - Création client" field to be visible on Magasin details page.',
      }
    )
    .toBeTruthy();

  await warnOnFailure('Failed to scroll Restrictif field label into view before reading checked state', () =>
    labelText.scrollIntoViewIfNeeded()
  );

  await expect
    .poll(
      async () => {
        const labeledInput = page.getByLabel(fieldLabel).first();
        if (await labeledInput.isVisible().catch(() => false)) {
          if (await labeledInput.isChecked().catch(() => false)) return true;
        }

        const namedCheckbox = page.getByRole('checkbox', { name: fieldLabel }).first();
        if (await namedCheckbox.isVisible().catch(() => false)) {
          const ariaChecked = (await namedCheckbox.getAttribute('aria-checked'))?.toLowerCase();
          if (ariaChecked === 'true') return true;
        }

        const fieldListItem = page
          .locator('[role="listitem"], li, .slds-form-element, .slds-item')
          .filter({ has: page.getByText(fieldLabel) })
          .first();
        if (await fieldListItem.isVisible().catch(() => false)) {
          const text = normalizeInline((await fieldListItem.innerText().catch(() => '')).trim());
          if (/(^|\W)(true|vrai|oui|checked|coch[ée])(\W|$)/i.test(text)) return true;

          const inputInsideField = fieldListItem.locator('input[type="checkbox"]').first();
          if (await inputInsideField.isVisible().catch(() => false)) {
            if (await inputInsideField.isChecked().catch(() => false)) return true;
          }

          const roleCheckboxInsideField = fieldListItem.locator('[role="checkbox"]').first();
          if (await roleCheckboxInsideField.isVisible().catch(() => false)) {
            const ariaChecked = (await roleCheckboxInsideField.getAttribute('aria-checked'))?.toLowerCase();
            if (ariaChecked === 'true') return true;
          }
        }

        return false;
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Expected "Restrictif - Création client" to be checked before opening the Related tab.',
      }
    )
    .toBeTruthy();

  const fieldContainer = page
    .locator('[role="listitem"], li, .slds-form-element, .slds-item, .slds-form-element__control')
    .filter({ has: page.getByText(fieldLabel) })
    .first();
  await warnOnFailure('Failed to scroll Restrictif field container into view before screenshot', () =>
    fieldContainer.scrollIntoViewIfNeeded()
  );
  const checkboxEvidenceScreenshot = await fieldContainer.screenshot().catch(async () => page.screenshot({ fullPage: true }));
  return checkboxEvidenceScreenshot;
}

// Ensures Related tab is active before reading related lists.
async function ensureRelatedTabActive(page: Page): Promise<void> {
  const relatedTab = page.getByRole('tab', { name: /Related|Associ/i }).first();
  await expect(relatedTab).toBeVisible({ timeout: 30000 });
  await relatedTab.scrollIntoViewIfNeeded();

  await expect
    .poll(
      async () => {
        if ((await relatedTab.getAttribute('aria-selected')) === 'true') return true;
        await relatedTab.click();
        if ((await relatedTab.getAttribute('aria-selected')) === 'true') return true;

        try {
          await relatedTab.press('Enter');
        } catch (error) {
          console.warn(`ensureRelatedTabActive: Enter fallback failed. Cause: ${String(error)}`);
        }
        return (await relatedTab.getAttribute('aria-selected')) === 'true';
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for the Magasin "Related" tab to become active.',
      }
    )
    .toBeTruthy();
}

// Waits for Contacts magasin related grid content to render after tab switch.
async function waitForRelatedContactsGrid(page: Page): Promise<Locator> {
  const contactsArticle = page.getByRole('article', { name: /Contacts magasin/i }).first();
  const relatedGrid = contactsArticle.locator('[role="grid"]').first();
  const deliveryHeader = contactsArticle.getByText(/Recevoir emails de livraison/i).first();
  const employeeHeader = contactsArticle.getByText(/Employ/i).first();

  await expect
    .poll(
      async () => {
        if (await relatedGrid.isVisible().catch(() => false)) return true;
        if (await deliveryHeader.isVisible().catch(() => false)) return true;
        if (await employeeHeader.isVisible().catch(() => false)) return true;
        return false;
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for Related contacts content (table/headers) to render.',
      }
    )
    .toBeTruthy();

  return relatedGrid;
}

async function findUniqueDeliveryEmailEmployee(grid: Locator): Promise<{ row: Locator; employeeName: string }> {
  const deliveryColumnIndex = await getColumnIndexByHeader(grid, /Recevoir emails de livraison/i);
  const employeeColumnIndex = await getColumnIndexByHeader(grid, /Employ/i);

  const rows = grid.locator('[role="row"], tr');
  const rowCount = await rows.count();
  const matchingRows: { row: Locator; employeeName: string }[] = [];

  for (let i = 0; i < rowCount; i++) {
    const row = rows.nth(i);
    const cells = row.locator('[role="gridcell"], [role="rowheader"], td, th');
    const cellCount = await cells.count().catch(() => 0);
    if (cellCount <= Math.max(deliveryColumnIndex, employeeColumnIndex)) continue;

    const deliveryCell = cells.nth(deliveryColumnIndex);
    const deliveryChecked = await isDeliveryEmailChecked(deliveryCell);
    if (!deliveryChecked) continue;

    const employeeCell = cells.nth(employeeColumnIndex);
    const employeeLink = employeeCell.getByRole('link').first();
    if (!(await employeeLink.isVisible().catch(() => false))) continue;

    const employeeName = normalizeInline((await employeeLink.innerText().catch(() => '')).trim());
    if (!employeeName) continue;

    matchingRows.push({ row, employeeName });
  }

  if (matchingRows.length !== 1) {
    throw new Error(
      `Expected exactly 1 related contact with "Recevoir emails de livraison" checked, but found ${matchingRows.length}.`
    );
  }

  return matchingRows[0];
}

// Resolves grid column index by matching normalized header text.
async function getColumnIndexByHeader(grid: Locator, headerPattern: RegExp): Promise<number> {
  const headers = grid.locator('[role="columnheader"], th');
  const count = await headers.count().catch(() => 0);

  for (let i = 0; i < count; i++) {
    const text = normalizeInline((await headers.nth(i).innerText().catch(() => '')).trim());
    if (headerPattern.test(text)) return i;
  }

  throw new Error(`Unable to locate column header matching ${headerPattern}.`);
}

// Detects checked delivery-email flag from checkbox controls or localized boolean text.
async function isDeliveryEmailChecked(cell: Locator): Promise<boolean> {
  const checkboxInput = cell.locator('input[type="checkbox"]').first();
  if (await checkboxInput.isVisible().catch(() => false)) {
    if (await checkboxInput.isChecked().catch(() => false)) return true;
  }

  const roleCheckbox = cell.locator('[role="checkbox"]').first();
  if (await roleCheckbox.isVisible().catch(() => false)) {
    const ariaChecked = await roleCheckbox.getAttribute('aria-checked');
    if ((ariaChecked ?? '').toLowerCase() === 'true') return true;
  }

  const cellText = normalizeInline((await cell.innerText().catch(() => '')).trim());
  return /(^|\W)(true|vrai|oui)(\W|$)/i.test(cellText);
}

// Asserts shell banner indicates delegated login-as identity.
async function assertLoggedInAs(page: Page, employeeName: string): Promise<void> {
  const strictBannerPattern = new RegExp(
    `Connect.*en tant que\\s+${escapeRegex(employeeName)}|Logged in as\\s+${escapeRegex(employeeName)}`,
    'i'
  );
  const iframeAsPattern = new RegExp(`Affichage\\s+en\\s+tant\\s+que\\s+${escapeRegex(employeeName)}`, 'i');
  const logoutAsControl = page.getByRole('link', { name: /Se d.*connecter en tant que|Log out as|Logout as/i }).first();

  await expect
    .poll(
      async () => {
        if (await logoutAsControl.isVisible().catch(() => false)) return true;

        const strictBanner = page.getByText(strictBannerPattern).first();
        if (await strictBanner.isVisible().catch(() => false)) return true;

        const iframeBanner = page.getByText(iframeAsPattern).first();
        if (await iframeBanner.isVisible().catch(() => false)) return true;

        for (const frame of page.frames()) {
          const frameBanner = frame.getByText(iframeAsPattern).first();
          if (await frameBanner.isVisible().catch(() => false)) return true;
        }

        return false;
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: `Waiting for login-as indicators for "${employeeName}" (banner, iframe label, or logout-as control).`,
      }
    )
    .toBeTruthy();
}

// Waits for activation success in modal and advances with "Suivant".
async function waitForBuyerActivationMessageAndContinue(page: Page): Promise<void> {
  const activationDialog = page.getByRole('dialog', { name: /Activer en tant qu['’]acheteur/i }).first();
  await expect(activationDialog).toBeVisible({ timeout: 30000 });

  const successMessage = activationDialog
    .getByText(/Le\(s\)\s*compte\(s\)\s*s[ée]lectionn[ée]\(s\)\s*ont\s*[ée]t[ée]\s*activ[ée]\(s\)\.?/i)
    .first();

  await expect
    .poll(
      async () => {
        if (await successMessage.isVisible().catch(() => false)) return true;
        const nextVisible = await activationDialog
          .getByRole('button', { name: /^Suivant$/i })
          .first()
          .isVisible()
          .catch(() => false);
        return nextVisible;
      },
      {
        timeout: 60000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for buyer-activation success state in activation dialog.',
      }
    )
    .toBeTruthy();

  const nextButton = activationDialog.getByRole('button', { name: /^Suivant$/i }).first();
  await expect(nextButton).toBeVisible({ timeout: 30000 });
  await nextButton.click();
}

// Scrolls to top and waits for header markers so screenshots include status/customer fields.
async function prepareAccountHeaderScreenshot(page: Page): Promise<void> {
  await waitForUrlIfPossible(page, /\/lightning\/r\/(?:Account|001)\//i, 60000, 'prepareAccountHeaderScreenshot');

  const heading = page.getByRole('heading', { name: /Compte|Account/i }).first();
  const statusFieldLabel = page.getByText(/Statut fiche client/i).first();
  const customerFieldLabel = page.getByText(/Num(?:\u00e9|e)ro Client/i).first();
  const buyerAction = page
    .getByRole('button', { name: /Activer en tant qu['’]acheteur|Désactiver en tant qu['’]acheteur/i })
    .first();

  await expect(heading).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => window.scrollTo(0, 0));

  await expect
    .poll(
      async () => {
        if (await statusFieldLabel.isVisible().catch(() => false)) return true;
        if (await customerFieldLabel.isVisible().catch(() => false)) return true;
        if (await buyerAction.isVisible().catch(() => false)) return true;
        return false;
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for account top section markers before screenshot.',
      }
    )
    .toBeTruthy();

  await delay(2500);
}

// Checks "Demande refusée", saves changes, waits for persisted True state, then captures screenshot.
async function setDemandeRefuseeAndSave(page: Page): Promise<Buffer> {
  const editDemandeRefusee = page
    .getByRole('button', {
      name: /Modifier Demande refusée|Modifier Demande refusee|Edit Demande refusée|Edit Demande refusee/i,
    })
    .first();
  await expect(editDemandeRefusee).toBeVisible({ timeout: 30000 });
  await editDemandeRefusee.click();

  const demandeCheckbox = page.getByLabel(/Demande refusée|Demande refusee/i).first();
  if (await demandeCheckbox.isVisible().catch(() => false)) {
    await ensureCheckboxChecked(demandeCheckbox, 'Demande refusee');
  } else {
    const roleCheckbox = page.getByRole('checkbox', { name: /Demande refusée|Demande refusee/i }).first();
    await expect(roleCheckbox).toBeVisible({ timeout: 20000 });
    await ensureCheckboxChecked(roleCheckbox, 'Demande refusee');
  }

  const saveButton = page
    .getByRole('button', { name: /^Enregistrer$|^Save$/i })
    .filter({ hasNotText: /Annuler|Cancel/i })
    .first();
  await expect(saveButton).toBeVisible({ timeout: 30000 });
  await saveButton.click();

  const confirmYes = page.getByRole('button', { name: /^Oui$|^Yes$/i }).first();
  if (await confirmYes.isVisible().catch(() => false)) {
    await confirmYes.click();
  }

  await expect
    .poll(
      async () => {
        const successToast = page.getByText(/enregistr|saved|mis à jour|mis a jour|updated/i).first();
        if (await successToast.isVisible().catch(() => false)) return true;
        const refusedValue = page.getByText(/Demande refusée|Demande refusee/i).first();
        return refusedValue.isVisible().catch(() => false);
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for reject save confirmation.',
      }
    )
    .toBeTruthy();

  const refusedListItem = page
    .locator('[role="listitem"], li')
    .filter({ has: page.getByText(/Demande refusée|Demande refusee/i) })
    .first();
  await expect
    .poll(
      () => readBooleanFieldValue(refusedListItem),
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for "Demande refusée" field to show True after save.',
      }
    )
    .toBe(true);

  await refusedListItem.scrollIntoViewIfNeeded();
  await delay(2000);
  return page.screenshot();
}

async function readBooleanFieldValue(fieldContainer: Locator): Promise<boolean | null> {
  if (!(await fieldContainer.isVisible().catch(() => false))) return null;

  const text = normalizeInline((await fieldContainer.innerText().catch(() => '')).trim());
  if (/(^|\W)(true|checked|coch[Ã©e])(\W|$)/i.test(text)) return true;
  if (/(^|\W)(false|not checked|unchecked|d[Ã©e]coch[Ã©e])(\W|$)/i.test(text)) return false;

  const checkbox = fieldContainer.locator('input[type="checkbox"], [role="checkbox"]').first();
  if (await checkbox.isVisible().catch(() => false)) {
    const ariaChecked = (await checkbox.getAttribute('aria-checked'))?.toLowerCase();
    if (ariaChecked === 'true') return true;
    if (ariaChecked === 'false') return false;

    const checked = await checkbox.isChecked().catch(() => null);
    if (checked !== null) return checked;
  }

  const checkedIcon = fieldContainer.locator('img[alt="Checked"], img[title="Checked"]').first();
  if (await checkedIcon.isVisible().catch(() => false)) return true;

  const uncheckedIcon = fieldContainer.locator('img[alt="Not Checked"], img[title="Not Checked"]').first();
  if (await uncheckedIcon.isVisible().catch(() => false)) return false;

  return null;
}

// Ensures a Salesforce checkbox is checked across native and Lightning role-checkbox renderings.
async function ensureCheckboxChecked(checkbox: Locator, label: string): Promise<void> {
  if (await isEditableCheckboxChecked(checkbox)) return;

  await checkbox.check().catch(async (error) => {
    console.warn(`ensureCheckboxChecked: native check failed for "${label}". Cause: ${String(error)}`);
  });
  if (await isEditableCheckboxChecked(checkbox)) return;

  await checkbox.click({ timeout: 10000 }).catch(async (error) => {
    console.warn(`ensureCheckboxChecked: click failed for "${label}". Cause: ${String(error)}`);
  });
  if (await isEditableCheckboxChecked(checkbox)) return;

  await checkbox.press('Space').catch(async (error) => {
    console.warn(`ensureCheckboxChecked: Space failed for "${label}". Cause: ${String(error)}`);
  });

  await expect
    .poll(() => isEditableCheckboxChecked(checkbox), {
      timeout: 10000,
      intervals: [250, 500, 1000],
      message: `Waiting for "${label}" checkbox to be checked before save.`,
    })
    .toBeTruthy();
}

async function isEditableCheckboxChecked(checkbox: Locator): Promise<boolean> {
  const ariaChecked = (await checkbox.getAttribute('aria-checked').catch(() => null))?.toLowerCase();
  if (ariaChecked === 'true') return true;
  if (ariaChecked === 'false') return false;

  return checkbox.isChecked().catch(() => false);
}

// Waits for URL pattern when possible and logs a warning instead of silently swallowing navigation races.
async function waitForUrlIfPossible(page: Page, pattern: RegExp, timeout: number, context: string): Promise<void> {
  try {
    await page.waitForURL(pattern, { timeout });
  } catch (error) {
    if (!pattern.test(page.url())) {
      console.warn(`${context}: waitForURL did not match "${String(pattern)}". Current URL: ${page.url()}. Cause: ${String(error)}`);
    }
  }
}
