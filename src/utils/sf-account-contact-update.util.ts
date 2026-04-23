import { expect, type Locator, type Page } from '@playwright/test';
import { type VerificationRow } from './sf-registration-verification.util';
import { escapeRegex } from './random.util';
import { normalizeInline } from './text.util';

export type AccountContactUpdateInput = {
  account: {
    siret: string;
    landline: string;
    comments: string;
  };
  contact: {
    firstName: string;
    lastName: string;
    mobile: string;
    email: string;
  };
};

// Updates editable account fields on the current Account record and verifies persisted values.
export async function updateAccountFieldsAndVerify(
  page: Page,
  input: AccountContactUpdateInput['account'],
  rows: VerificationRow[]
): Promise<void> {
  if (!isValidSiret(input.siret)) {
    throw new Error(`Invalid SIRET test input "${input.siret}". Provide a checksum-valid 14-digit SIRET.`);
  }

  await waitForRecordEditability(page, /\/lightning\/r\/(?:Account|001)\//i, 'updateAccountFieldsAndVerify');
  await ensureAccountDetailsContext(page);

  await openEditForm(page);
  await fillTextboxByLabel(page, /Num(?:\u00E9|e)ro Siret/i, input.siret);
  await fillTextboxByLabel(page, /T(?:\u00E9|e)l(?:\u00E9|e)phone fixe/i, input.landline);
  await fillTextboxByLabel(page, /Commentaires|Comments/i, input.comments);

  await saveEditForm(page);
  await ensureAccountDetailsContext(page);

  await verifyFieldValueNearLabel(page, /Num(?:\u00E9|e)ro Siret/i, input.siret, 'Updated SIRET', rows);
  await verifyPhoneFieldValueNearLabel(page, /T(?:\u00E9|e)l(?:\u00E9|e)phone fixe/i, input.landline, 'Updated Landline', rows);
  await verifyFieldValueNearLabel(page, /Commentaires|Comments/i, input.comments, 'Updated Comments', rows);
}

// Opens the first associated contact from account card/list and verifies contact URL navigation.
export async function openFirstAssociatedContact(page: Page): Promise<void> {
  assertPageOpen(page, 'openFirstAssociatedContact');
  const associatedSection = page.getByRole('article', { name: /contacts associ(?:\u00E9|e)s/i }).first();
  await associatedSection.scrollIntoViewIfNeeded();
  await expect(associatedSection).toBeVisible({ timeout: 30000 });

  const contactLink = associatedSection.locator('a[href*="/lightning/r/Contact/"], a[href*="/lightning/r/003"]').first();
  await contactLink.scrollIntoViewIfNeeded();
  await expect(contactLink).toBeVisible({ timeout: 30000 });
  const href = (await contactLink.getAttribute('href').catch(() => '')) ?? '';

  let navigatedByClick = true;
  try {
    await Promise.all([
      page.waitForURL(/\/lightning\/r\/(?:Contact|003)\//i, { timeout: 15000 }),
      contactLink.click(),
    ]);
  } catch {
    navigatedByClick = false;
  }

  if (!navigatedByClick || !/\/lightning\/r\/(?:Contact|003)\//i.test(page.url())) {
    if (!href) {
      throw new Error('openFirstAssociatedContact: contact link was visible but had no href to navigate.');
    }
    await page.goto(href, { waitUntil: 'domcontentloaded' });
  }

  await waitForRecordEditability(page, /\/lightning\/r\/(?:Contact|003)\//i, 'openFirstAssociatedContact', true);
}

// Updates editable contact fields on current Contact record and verifies persisted values.
export async function updateContactFieldsAndVerify(
  page: Page,
  input: AccountContactUpdateInput['contact'],
  rows: VerificationRow[]
): Promise<void> {
  await waitForRecordEditability(page, /\/lightning\/r\/(?:Contact|003)\//i, 'updateContactFieldsAndVerify', true);
  await openEditForm(page);

  await fillTextboxByLabel(page, /Pr(?:\u00E9|e)nom|First Name/i, input.firstName);
  await fillTextboxByLabel(page, /^Nom$|Last Name/i, input.lastName);
  await fillTextboxByLabel(page, /T(?:\u00E9|e)l(?:\u00E9|e)phone portable|Mobile/i, input.mobile);
  await fillTextboxByLabel(page, /Email|Adresse Mail/i, input.email);

  await saveEditForm(page);

  await verifyContactHeadingName(page, `${input.firstName} ${input.lastName}`, rows, input.firstName, input.lastName);
  await verifyLinkFieldValue(page, input.mobile, 'Updated Contact Mobile', rows);
  await verifyLinkFieldValue(page, input.email, 'Updated Contact Email', rows);
}

// Opens record edit form from the standard highlight-panel action.
async function openEditForm(page: Page): Promise<void> {
  assertPageOpen(page, 'openEditForm');
  const editAction = page.getByRole('button', { name: /^Edit$|^Modifier$/i }).first();
  await expect(editAction).toBeVisible({ timeout: 30000 });
  await editAction.click();

  const saveButton = page
    .getByRole('button', { name: /^Enregistrer$|^Save$/i })
    .filter({ hasNotText: /Annuler|Cancel/i })
    .first();
  await expect(saveButton).toBeVisible({ timeout: 30000 });
}

// Fills a textbox/textarea by label in edit mode and asserts value was set.
async function fillTextboxByLabel(page: Page, labelPattern: RegExp, value: string): Promise<void> {
  const textbox = page.getByRole('textbox', { name: labelPattern }).first();

  if (await textbox.isVisible().catch(() => false)) {
    await textbox.fill(value);
    await expect(textbox).toHaveValue(value);
    return;
  }

  const namedTextarea = page.getByLabel(labelPattern).first();
  if (await namedTextarea.isVisible().catch(() => false)) {
    await namedTextarea.fill(value);
    await expect(namedTextarea).toHaveValue(value);
    return;
  }

  throw new Error(`Unable to locate editable input for label pattern ${String(labelPattern)}.`);
}

// Saves edit form and waits for save feedback to settle.
async function saveEditForm(page: Page): Promise<void> {
  const saveButton = page
    .getByRole('button', { name: /^Enregistrer$|^Save$/i })
    .filter({ hasNotText: /Annuler|Cancel/i })
    .first();
  await expect(saveButton).toBeVisible({ timeout: 30000 });
  await saveButton.click();

  await expect
    .poll(
      async () => {
        const successToast = page.getByText(/enregistr|saved|mis \u00E0 jour|updated/i).first();
        if (await successToast.isVisible().catch(() => false)) return true;
        return !(await saveButton.isVisible().catch(() => false));
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for Salesforce record save to complete.',
      }
    )
    .toBeTruthy();
}

// Verifies displayed summary value near label and records a match/mismatch row.
async function verifyFieldValueNearLabel(
  page: Page,
  labelPattern: RegExp,
  expectedValue: string,
  fieldName: string,
  rows: VerificationRow[]
): Promise<void> {
  const expectedPattern = new RegExp(`\\b${escapeRegex(expectedValue)}\\b`, 'i');
  const expectedVisibleValue = page.getByText(expectedPattern).first();
  let observedValue = 'Not visible';
  const matched = await expect
    .poll(
      async () => {
        // Fast path: if the persisted value itself is visibly rendered, treat it as matched.
        if (await expectedVisibleValue.isVisible().catch(() => false)) {
          observedValue = expectedValue;
          return true;
        }

        observedValue = (await readValueNearLabel(page, labelPattern)) ?? 'Not visible';
        if (!observedValue || observedValue === 'Not visible') return false;
        const text = normalizeInline(observedValue);
        if (expectedPattern.test(text)) return true;
        if (matchesByDigits(text, expectedValue)) return true;
        return false;
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: `Waiting for "${fieldName}" value to persist after save.`,
      }
    )
    .toBeTruthy()
    .then(() => true)
    .catch(() => false);

  rows.push({
    field: fieldName,
    entered: expectedValue,
    observed: observedValue,
    status: matched ? 'MATCH' : 'MISMATCH',
  });

  if (!matched) {
    throw new Error(`Field "${fieldName}" mismatch. Expected "${expectedValue}", observed "${observedValue}".`);
  }
}

// Verifies a saved value rendered as a link (phone/email) and records a verification row.
async function verifyLinkFieldValue(page: Page, expectedValue: string, fieldName: string, rows: VerificationRow[]): Promise<void> {
  const exactLink = page.getByRole('link', { name: new RegExp(`^${escapeRegex(expectedValue)}$`, 'i') }).first();
  const partialLink = page.getByRole('link', { name: new RegExp(escapeRegex(expectedValue), 'i') }).first();

  const visible = await expect
    .poll(
      async () => {
        if ((await exactLink.isVisible().catch(() => false)) || (await partialLink.isVisible().catch(() => false))) {
          return true;
        }

        const links = page.locator('a[href^="tel:"], a[href^="mailto:"]');
        const count = await links.count().catch(() => 0);
        for (let i = 0; i < count; i++) {
          const link = links.nth(i);
          if (!(await link.isVisible().catch(() => false))) continue;
          const href = (await link.getAttribute('href').catch(() => '')) ?? '';
          const text = normalizeInline((await link.innerText().catch(() => '')).trim());

          if (href.toLowerCase().includes(expectedValue.toLowerCase()) || text.toLowerCase().includes(expectedValue.toLowerCase())) {
            return true;
          }
          if (matchesByDigits(`${href} ${text}`, expectedValue)) {
            return true;
          }
        }
        return false;
      },
      {
        timeout: 20000,
        intervals: [250, 500, 1000, 2000],
        message: `Waiting for "${fieldName}" link value to persist after save.`,
      }
    )
    .toBeTruthy()
    .then(() => true);

  rows.push({
    field: fieldName,
    entered: expectedValue,
    observed: visible ? expectedValue : 'Not visible',
    status: visible ? 'MATCH' : 'MISMATCH',
  });
}

// Verifies phone-like field by label using tel link (or fallback text) in the same field container.
async function verifyPhoneFieldValueNearLabel(
  page: Page,
  labelPattern: RegExp,
  expectedValue: string,
  fieldName: string,
  rows: VerificationRow[]
): Promise<void> {
  let observedValue = '';
  const matched = await expect
    .poll(
      async () => {
        observedValue = (await readPhoneValueNearLabel(page, labelPattern)) ?? '';
        if (!observedValue) return false;
        const normalized = normalizeInline(observedValue);
        return normalized.toLowerCase().includes(expectedValue.toLowerCase()) || matchesByDigits(normalized, expectedValue);
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: `Waiting for "${fieldName}" value to persist after save.`,
      }
    )
    .toBeTruthy()
    .then(() => true)
    .catch(() => false);

  rows.push({
    field: fieldName,
    entered: expectedValue,
    observed: observedValue || 'Not visible',
    status: matched ? 'MATCH' : 'MISMATCH',
  });

  if (!matched) {
    throw new Error(`Field "${fieldName}" mismatch. Expected "${expectedValue}", observed "${observedValue || 'Not visible'}".`);
  }
}

// Verifies a saved value rendered as plain text and records a verification row.
async function verifyTextFieldContains(page: Page, expectedValue: string, fieldName: string, rows: VerificationRow[]): Promise<void> {
  const textLocator = page.locator('lightning-formatted-text, span, p, div').filter({ hasText: expectedValue }).first();
  const visible = await expect
    .poll(async () => await textLocator.isVisible().catch(() => false), {
      timeout: 20000,
      intervals: [250, 500, 1000, 2000],
      message: `Waiting for "${fieldName}" text value to persist after save.`,
    })
    .toBeTruthy()
    .then(() => true);

  rows.push({
    field: fieldName,
    entered: expectedValue,
    observed: visible ? expectedValue : 'Not visible',
    status: visible ? 'MATCH' : 'MISMATCH',
  });
}

// Verifies contact header reflects updated first+last name.
async function verifyContactHeadingName(
  page: Page,
  expectedFullName: string,
  rows: VerificationRow[],
  firstName: string,
  lastName: string
): Promise<void> {
  const heading = page.getByRole('heading', {
    name: new RegExp(`${escapeRegex(firstName)}.*${escapeRegex(lastName)}|${escapeRegex(lastName)}.*${escapeRegex(firstName)}`, 'i'),
  }).first();
  const visible = await expect
    .poll(async () => await heading.isVisible().catch(() => false), {
      timeout: 20000,
      intervals: [250, 500, 1000, 2000],
      message: 'Waiting for updated contact heading name after save.',
    })
    .toBeTruthy()
    .then(() => true);

  rows.push({
    field: 'Updated Contact Name',
    entered: expectedFullName,
    observed: visible ? expectedFullName : 'Not visible',
    status: visible ? 'MATCH' : 'MISMATCH',
  });
}

// Matches numeric identifiers/phones even when Salesforce formats values with spaces/separators.
function matchesByDigits(observedText: string, expectedValue: string): boolean {
  const expectedDigits = expectedValue.replace(/\D/g, '');
  if (expectedDigits.length < 8) return false;
  const observedDigits = observedText.replace(/\D/g, '');
  return observedDigits.includes(expectedDigits);
}

// Reads visible field value from the nearest listitem/container associated with label text.
async function readValueNearLabel(page: Page, labelPattern: RegExp): Promise<string | null> {
  const scoped = page
    .locator('[role="listitem"], li, .slds-item, .slds-form-element')
    .filter({ has: page.getByText(labelPattern) });
  const count = await scoped.count().catch(() => 0);

  for (let i = 0; i < count; i++) {
    const container = scoped.nth(i);
    if (!(await container.isVisible().catch(() => false))) continue;

    // Prefer Salesforce summary value blocks inside the same field container.
    const valueCandidateLocators = [
      container.locator('a[href*="/lightning/r/"]').first(),
      container.locator('.slds-form-element__static').first(),
      container.locator('[data-output-element-id]').first(),
      container.locator('p').nth(1),
      container.locator('span').filter({ hasText: /\S/ }).first(),
    ];
    for (const candidate of valueCandidateLocators) {
      const text = normalizeInline((await candidate.innerText().catch(() => '')).trim());
      if (text && !labelPattern.test(text) && !/^Skip to /i.test(text)) {
        return text;
      }
    }

    const rawText = (await container.innerText().catch(() => '')).trim();
    if (!rawText) continue;

    const parts = rawText
      .split(/\r?\n+/)
      .map((item) => normalizeInline(item))
      .filter(Boolean);
    const value = parts.find(
      (part) =>
        !labelPattern.test(part) &&
        part.length > 1 &&
        !/^Skip to /i.test(part) &&
        !/^(Edit|Modifier)\b/i.test(part)
    );
    if (value) return value;

    // Fallback: some Salesforce cells render label/value/edit action on one single line.
    const normalizedRaw = normalizeInline(rawText);
    const withoutLabel = normalizedRaw
      .replace(labelPattern, '')
      .replace(/\b(Edit|Modifier)\b.*$/i, '')
      .trim();
    if (withoutLabel && !/^Skip to /i.test(withoutLabel)) {
      return withoutLabel;
    }

    // Last fallback for numeric identifiers (e.g. SIRET rendered inline).
    const digitsChunk = normalizedRaw.match(/(?:\d[\d\s]{7,}\d)/);
    if (digitsChunk?.[0]) {
      return normalizeInline(digitsChunk[0]);
    }
  }

  return null;
}

// Reads phone value near label via tel link or numeric fallback in the same field container.
async function readPhoneValueNearLabel(page: Page, labelPattern: RegExp): Promise<string | null> {
  const fieldContainers = page
    .locator('[role="listitem"], li, .slds-item, .slds-form-element')
    .filter({ has: page.getByText(labelPattern) });
  const count = await fieldContainers.count().catch(() => 0);

  for (let i = 0; i < count; i++) {
    const container = fieldContainers.nth(i);
    if (!(await container.isVisible().catch(() => false))) continue;

    const telLink = container.locator('a[href^="tel:"]').first();
    if (await telLink.isVisible().catch(() => false)) {
      const text = normalizeInline((await telLink.innerText().catch(() => '')).trim());
      if (text) return text;
      const href = (await telLink.getAttribute('href').catch(() => '')) ?? '';
      if (href) return href.replace(/^tel:/i, '').trim();
    }

    const rawText = normalizeInline((await container.innerText().catch(() => '')).trim());
    if (!rawText) continue;
    const digitChunk = rawText.match(/(?:\+?\d[\d\s().-]{7,}\d)/);
    if (digitChunk?.[0]) return normalizeInline(digitChunk[0]);
  }

  return null;
}

// Waits for record URL and top-level edit action to become ready.
async function waitForRecordEditability(
  page: Page,
  urlPattern: RegExp,
  context: string,
  strictUrlMatch = false
): Promise<void> {
  assertPageOpen(page, context);
  try {
    await page.waitForURL(urlPattern, { timeout: 30000 });
  } catch (error) {
    if (strictUrlMatch || !urlPattern.test(page.url())) {
      throw new Error(
        `${context}: expected URL ${String(urlPattern)} but got "${page.url()}". Cause: ${String(error)}`
      );
    }
  }

  const editAction = page.getByRole('button', { name: /^Edit$|^Modifier$/i }).first();
  await expect(editAction).toBeVisible({ timeout: 30000 });
}

// Guards UI actions by ensuring the Playwright page is still open.
function assertPageOpen(page: Page, context: string): void {
  if (page.isClosed()) {
    throw new Error(`${context}: Page/context was already closed before UI interaction. Check earlier failure/timeout in this test.`);
  }
}

// Salesforce can leave viewport in lower related sections after save;
// normalize back to Details area before account-field verifications.
async function ensureAccountDetailsContext(page: Page): Promise<void> {
  const detailsTab = page.getByRole('tab', { name: /^Details$|^Détails$/i }).first();
  if (await detailsTab.isVisible().catch(() => false)) {
    await detailsTab.click();
  }

  const heading = page.getByRole('heading', { level: 1 }).first();
  if (await heading.isVisible().catch(() => false)) {
    await heading.scrollIntoViewIfNeeded();
  } else {
    await page.keyboard.press('Home').catch(() => undefined);
  }
}

// Validates SIRET digits with Luhn checksum.
function isValidSiret(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  if (!/^\d{14}$/.test(digits)) return false;

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

