import { expect, type Locator, type Page } from '@playwright/test';
import { waitForSalesforceResetLinkFromGraph, waitForSalesforceResetLinkFromImap } from './sf-reset-email.util';
import type { Dialog } from '@playwright/test';
import { dismissCookies } from './cookie-banner.util';
import { formatError, optionalOnTimeout, warnOnFailure } from './soft-failure.util';
import { pollUntil } from './wait.util';

const RESET_PASSWORD_ACTION_PATTERN = /R(?:e|\u00e9)initialiser le mot de passe|Reset Password/i;

// Clicks Reset Password, confirms popup, and validates reset-init message.
export async function triggerResetPasswordFromBo(page: Page): Promise<Page> {
  const actionPage = await ensureResetPasswordContext(page);

  const vfFrame = actionPage.frameLocator('iframe[name^="vfFrameId_"]');
  const vfFrameResetRoleButton = vfFrame.getByRole('button', { name: /^Reset Password$/i }).first();
  const vfFrameResetNamedInput = vfFrame.locator('input[name="resetPW"]').first();

  let resetAction = (await vfFrameResetRoleButton.isVisible().catch(() => false))
    ? vfFrameResetRoleButton
    : (await vfFrameResetNamedInput.isVisible().catch(() => false))
      ? vfFrameResetNamedInput
      : await findVisibleResetAction(actionPage);
  if (!resetAction) {
    const moreActions = actionPage.getByRole('button', { name: /Show more actions|Afficher plus d'actions/i }).first();
    if (await moreActions.isVisible().catch(() => false)) {
      await moreActions.click();
    }
  }
  resetAction = await waitForVisibleResetAction(actionPage, 20000);
  const requestLog: string[] = [];
  const onRequest = (req: { method: () => string; url: () => string }) => {
    requestLog.push(`${req.method()} ${req.url()}`);
  };
  let sawResetConfirmDialog = false;
  let dialogMessage = '';
  const onDialog = async (dialog: Dialog) => {
    dialogMessage = dialog.message();
    if (/reset password for this user\?/i.test(dialogMessage)) {
      sawResetConfirmDialog = true;
      await dialog.accept();
      return;
    }
    await dialog.dismiss();
  };
  actionPage.on('request', onRequest);
  actionPage.on('dialog', onDialog);

  const verifiedDomainPolicyBannerVisible = await actionPage
    .getByText(/Salesforce now sends emails only from verified domains/i)
    .first()
    .isVisible()
    .catch(() => false);

  let successReached = false;
  let successWaitError = '';
  try {
    await resetAction.click({ noWaitAfter: true });

    await pollUntil(() => sawResetConfirmDialog, {
      timeout: 7000,
      intervals: [250, 500, 1000],
      message: 'Waiting for native reset-confirm dialog after clicking Reset Password.',
    });

    await expect(actionPage).toHaveURL(/PasswordEdit/i, { timeout: 15000 });

    const resetSuccessMessage = vfFrame
      .getByText(
        /A new password .* has been sent via email|Un nouveau mot de passe .* envoy(?:e|é).*e-?mail|reset password email/i
      )
      .first();
    await expect(resetSuccessMessage).toBeVisible({ timeout: 30000 });
    successReached = true;
  } catch (error) {
    successWaitError = error instanceof Error ? error.message : String(error);
  } finally {
    actionPage.off('dialog', onDialog);
    actionPage.off('request', onRequest);
  }

  if (!successReached) {
    const recentRequests = requestLog.slice(-8).join(' | ');
    throw new Error(
      `Reset Password click executed, but no confirmation popup/success text appeared. ` +
        `Dialog seen: ${sawResetConfirmDialog}${dialogMessage ? ` (${dialogMessage})` : ''}. ` +
        `Verified-domain policy banner visible: ${verifiedDomainPolicyBannerVisible}. ` +
        `${successWaitError ? `Wait error: ${successWaitError}. ` : ''}` +
        `URL: ${actionPage.url()} | Recent requests: ${recentRequests}`
    );
  }

  return actionPage;
}

// Reads the email displayed on the Salesforce message page when present.
export async function readDisplayedEmail(page: Page): Promise<string | null> {
  const emailRegex = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

  // First try explicit mailto links in all frames (Change Password page is iframe-based in Setup).
  for (const frame of page.frames()) {
    const mailto = frame.locator('a[href^="mailto:"]').first();
    if (await mailto.isVisible().catch(() => false)) {
      const raw = (await mailto.innerText().catch(() => '')).trim();
      const match = raw.match(emailRegex);
      if (match?.[0]) return match[0];
    }
  }

  // Fallback: parse visible body text in each frame.
  for (const frame of page.frames()) {
    const bodyText = await frame.locator('body').innerText().catch(() => '');
    const match = bodyText.match(emailRegex);
    if (match?.[0]) return match[0];
  }

  return null;
}

// Verifies that the current Salesforce contact record displays the expected contact email.
export async function assertCurrentContactEmail(page: Page, expectedEmail: string): Promise<void> {
  const emailCandidates = page.locator('a[href^="mailto:"]').filter({ hasText: new RegExp(escapeRegex(expectedEmail), 'i') });
  const candidateCount = await emailCandidates.count().catch(() => 0);
  for (let i = 0; i < candidateCount; i++) {
    if (await emailCandidates.nth(i).isVisible().catch(() => false)) return;
  }

  // Fallback: if duplicated hidden nodes exist in Lightning, assert by page text content.
  await expect(
    page.locator('body'),
    `Expected contact email "${expectedEmail}" was not found in current contact page content.`
  ).toContainText(new RegExp(escapeRegex(expectedEmail), 'i'), { timeout: 30000 });
}

// Ensures we are on a page where reset-password action is available; navigates via user links when needed.
async function ensureResetPasswordContext(page: Page): Promise<Page> {
  let activePage = await pickBestPageForResetContext(page);
  if (await hasFrenchResetAction(activePage)) return activePage;

  // Preferred path: from Contact page, open customer-user context first.
  activePage = await openCustomerUserFromContactIfPossible(activePage);
  activePage = await pickBestPageForResetContext(activePage);
  await waitForUserContextToSettle(activePage);
  if (await hasFrenchResetAction(activePage)) return activePage;
  activePage = await openUserDetailFromUserRecordIfPossible(activePage);
  await waitForUserContextToSettle(activePage);
  if (await hasFrenchResetAction(activePage)) return activePage;
  if (await waitForVisibleResetActionIfAny(activePage, 10000)) return activePage;

  const pageUrls = activePage.context().pages().map((p) => p.url()).filter(Boolean).join(' | ');
  throw new Error(
    `Unable to locate actionable "Réinitialiser le mot de passe"/"Reset Password" after View Customer User flow. ` +
      `Active URL: ${activePage.url()} | Open pages: ${pageUrls}`
  );
}

async function openUserDetailFromUserRecordIfPossible(page: Page): Promise<Page> {
  if (!/\/lightning\/r\/(?:User|005)\//i.test(page.url())) return page;

  let userDetailAction = await waitForFirstVisible(
    page,
    page.getByRole('button', { name: /User Detail(?:s)?|D(?:e|\u00e9)tails utilisateur/i }).first(),
    page.getByRole('link', { name: /User Detail(?:s)?|D(?:e|\u00e9)tails utilisateur/i }).first()
  );

  if (!userDetailAction) {
    await warnOnFailure(`Reload failed while looking for User Detail action. URL: ${page.url()}`, () =>
      page.reload({ waitUntil: 'domcontentloaded' })
    );
    userDetailAction = await waitForFirstVisible(
      page,
      page.getByRole('button', { name: /User Detail(?:s)?|D(?:e|\u00e9)tails utilisateur/i }).first(),
      page.getByRole('link', { name: /User Detail(?:s)?|D(?:e|\u00e9)tails utilisateur/i }).first()
    );
  }

  if (!userDetailAction) return page;

  const popupPromise = optionalOnTimeout('Optional User Detail popup did not open before timeout', () =>
    page.context().waitForEvent('page', { timeout: 5000 })
  );
  await userDetailAction.click();
  const popupPage = await popupPromise;
  if (popupPage) {
    await warnOnFailure(`User Detail popup did not reach domcontentloaded. URL: ${popupPage.url()}`, () =>
      popupPage.waitForLoadState('domcontentloaded')
    );
    await waitForVisibleResetActionIfAny(popupPage, 20000);
    return popupPage;
  }

  await warnOnFailure(`User Detail navigation did not reach domcontentloaded. URL: ${page.url()}`, () =>
    page.waitForLoadState('domcontentloaded')
  );
  await waitForVisibleResetActionIfAny(page, 20000);
  return page;
}

// Chooses the page most likely to allow reset now (including Setup iframe-hosted user page).
async function pickBestPageForResetContext(page: Page): Promise<Page> {
  for (const p of page.context().pages()) {
    if (await hasFrenchResetAction(p)) return p;
  }
  return pickBestNonSetupPage(page);
}


// Detects French reset-password action presence on current page context.
async function hasFrenchResetAction(page: Page): Promise<boolean> {
  return Boolean(await findVisibleResetAction(page));
}

function resetInputSelector(): string {
  return [
    'input[type="button"][value*="Reset Password"]',
    'input[type="submit"][value*="Reset Password"]',
    'input[title*="Reset Password"]',
    'input[aria-label*="Reset Password"]',
    'button[title*="Reset Password"]',
    'input[type="button"][value*="Réinitialiser"]',
    'input[type="submit"][value*="Réinitialiser"]',
    'input[title*="Réinitialiser"]',
    'input[aria-label*="Réinitialiser"]',
    'button[title*="Réinitialiser"]',
    'input[type="button"][value*="RÃ©initialiser"]',
    'input[type="submit"][value*="RÃ©initialiser"]',
  ].join(', ');
}

async function firstVisible(...locators: Locator[]): Promise<Locator | null> {
  for (const locator of locators) {
    if (await locator.isVisible().catch(() => false)) return locator;
  }
  return null;
}

async function findVisibleResetAction(page: Page): Promise<Locator | null> {
  const topLevel = await firstVisible(
    page.getByRole('button', { name: RESET_PASSWORD_ACTION_PATTERN }).first(),
    page.getByRole('link', { name: RESET_PASSWORD_ACTION_PATTERN }).first(),
    page.getByRole('menuitem', { name: RESET_PASSWORD_ACTION_PATTERN }).first(),
    page.locator('button, a, [role="menuitem"]').filter({ hasText: RESET_PASSWORD_ACTION_PATTERN }).first(),
    page.locator(resetInputSelector()).first()
  );
  if (topLevel) return topLevel;

  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    const frameMatch = await firstVisible(
      frame.getByRole('button', { name: RESET_PASSWORD_ACTION_PATTERN }).first(),
      frame.getByRole('link', { name: RESET_PASSWORD_ACTION_PATTERN }).first(),
      frame.getByRole('menuitem', { name: RESET_PASSWORD_ACTION_PATTERN }).first(),
      frame.locator('button, a, [role="menuitem"]').filter({ hasText: RESET_PASSWORD_ACTION_PATTERN }).first(),
      frame.locator(resetInputSelector()).first()
    );
    if (frameMatch) return frameMatch;
  }

  return null;
}

async function waitForVisibleResetAction(page: Page, timeoutMs = 15000): Promise<Locator> {
  let match: Locator | null = null;
  let waitError: unknown;
  try {
    await pollUntil(
      async () => {
        match = await findVisibleResetAction(page);
        return Boolean(match);
      },
      {
        timeout: timeoutMs,
        intervals: [250, 500, 1000, 2000],
        message: `Waiting for Reset Password action in top page or iframes. URL: ${page.url()}`,
      }
    );
  } catch (error) {
    waitError = error;
  }

  if (match) return match;

  throw new Error(
    `Reset Password action was not found in top page or iframes within ${timeoutMs}ms. URL: ${page.url()}. ` +
      `${waitError ? `Cause: ${formatError(waitError)}` : 'No matching locator was visible.'}`
  );
}

async function waitForVisibleResetActionIfAny(page: Page, timeoutMs = 10000): Promise<boolean> {
  try {
    await waitForVisibleResetAction(page, timeoutMs);
    return true;
  } catch {
    return false;
  }
}

// Opens customer-user context from Contact page via "View Customer User"/"Afficher l'utilisateur client".
async function openCustomerUserFromContactIfPossible(page: Page): Promise<Page> {
  if (!/\/lightning\/r\/(?:Contact|003)\//i.test(page.url())) return page;

  if (await openRelatedUserLinkIfPossible(page)) {
    await waitForUserContextToSettle(page);
    return page;
  }

  const viewCustomerCandidates = () => [
    page.getByRole('button', { name: /Afficher l'utilisateur client|Afficher utilisateur client|View Customer User/i }).first(),
    page.getByRole('link', { name: /Afficher l'utilisateur client|Afficher utilisateur client|View Customer User/i }).first(),
    page.locator('button, a').filter({ hasText: /Afficher l'utilisateur client|Afficher utilisateur client|View Customer User/i }).first(),
  ];

  let viewCustomerAction: Locator | null = null;
  await pollUntil(
    async () => {
      if (await openRelatedUserLinkIfPossible(page)) return true;
      viewCustomerAction = await firstVisible(...viewCustomerCandidates());
      return Boolean(viewCustomerAction);
    },
    {
      timeout: 15000,
      intervals: [250, 500, 1000, 2000],
      message: 'Waiting for RelatedUser or View Customer User action on Contact page.',
    }
  );

  if (viewCustomerAction) {
    const popupPromise = optionalOnTimeout('Optional customer-user popup did not open before timeout', () =>
      page.context().waitForEvent('page', { timeout: 5000 })
    );
    await viewCustomerAction.click();

    const popupPage = await popupPromise;
    if (popupPage) {
      await warnOnFailure(`Customer-user popup did not reach domcontentloaded. URL: ${popupPage.url()}`, () =>
        popupPage.waitForLoadState('domcontentloaded')
      );
      const popupUrl = popupPage.url();
      if (/\/lightning\/setup\//i.test(popupUrl)) {
        await warnOnFailure(`Failed to close setup popup after View Customer User. URL: ${popupUrl}`, () =>
          popupPage.close()
        );
        await waitForUserContextToSettle(page);
        return pickBestNonSetupPage(page);
      }
      await waitForUserContextToSettle(popupPage);
      return popupPage;
    }

    await waitForUserContextToSettle(page);
    return pickBestNonSetupPage(page);
  }

  throw new Error('View Customer User/Afficher l\'utilisateur client action is not visible on Contact page.');
}

async function openRelatedUserLinkIfPossible(page: Page): Promise<boolean> {
  const relatedUserLink = await firstVisible(
    page
      .locator('[role="listitem"], li, .slds-form-element, .slds-item, div')
      .filter({ has: page.getByText(/^RelatedUser$/i) })
      .locator('a[href*="/lightning/r/User/"], a[href*="/lightning/r/005"]')
      .first(),
    page.locator('a[href*="/lightning/r/User/"], a[href*="/lightning/r/005"]').filter({ hasText: /.+/ }).first()
  );

  if (!relatedUserLink) return false;

  const href = await relatedUserLink.getAttribute('href');
  if (href) {
    await page.goto(new URL(href, page.url()).toString(), { waitUntil: 'domcontentloaded' });
  } else {
    await relatedUserLink.click();
  }
  await page.waitForURL(/\/lightning\/r\/(?:User|005)\//i, { timeout: 30000 });
  return true;
}

// Selects a likely working Salesforce record page when console opens extra Setup/workspace tabs.
function pickBestNonSetupPage(page: Page): Page {
  const pages = page.context().pages();
  let best = page;
  let bestScore = scorePage(page);
  for (const p of pages) {
    const s = scorePage(p);
    if (s > bestScore) {
      best = p;
      bestScore = s;
    }
  }
  return best;
}

function scorePage(page: Page): number {
  const url = page.url();
  if (!url) return -10;
  let score = 0;
  if (/\/lightning\/r\/User\//i.test(url)) score += 5;
  if (/\/lightning\/r\/Contact\//i.test(url)) score += 4;
  if (/\/lightning\//i.test(url)) score += 1;
  if (/\/lightning\/setup\//i.test(url)) score -= 10;
  return score;
}

// Waits until Lightning redirects settle and we land on a usable user context.
async function waitForUserContextToSettle(page: Page, timeoutMs = 30000): Promise<void> {
  let lastUrl = '';
  let stableTicks = 0;
  let didSettle = false;
  let lastLoadStateError = '';
  let waitError: unknown;

  try {
    await pollUntil(
      async () => {
        try {
          await page.waitForLoadState('domcontentloaded');
        } catch (error) {
          lastLoadStateError = formatError(error);
        }
        const currentUrl = page.url();
        const isSetup = /\/lightning\/setup\//i.test(currentUrl);
        const hasUserDetail = await page
          .getByRole('button', { name: /User Detail(?:s)?|D(?:e|\u00e9)tails utilisateur/i })
          .first()
          .isVisible()
          .catch(() => false);
        const hasReset = await hasFrenchResetAction(page);

        if (currentUrl === lastUrl) stableTicks += 1;
        else stableTicks = 0;
        lastUrl = currentUrl;

        didSettle = (hasReset || hasUserDetail || isSetup) && stableTicks >= 2;
        return didSettle;
      },
      {
        timeout: timeoutMs,
        intervals: [500, 1000, 2000],
        message: 'Waiting for Salesforce user context to stabilize after navigation.',
      }
    );
  } catch (error) {
    waitError = error;
  }

  if (didSettle) return;

  if (/\/lightning\/r\/User\//i.test(page.url())) return;

  throw new Error(
    `User context did not stabilize after navigation. Last URL: ${page.url()}. ` +
      `${lastLoadStateError ? `Last load-state error: ${lastLoadStateError}. ` : ''}` +
      `${waitError ? `Wait error: ${formatError(waitError)}` : ''}`
  );
}

// Returns reset link either from manual env var or by polling mailbox via Graph.
export async function resolveResetLink(options: {
  resetFlowStartedAt: Date;
  subjectKeyword: string;
  mailboxWaitMs: number;
  recipientEmail?: string;
}): Promise<string> {
  const manualLink = process.env.SF_RESET_LINK_MANUAL?.trim();
  if (manualLink) {
    return manualLink;
  }

  const fetchedLink = hasImapConfig()
    ? await retryTransientMailboxErrors(() =>
      waitForSalesforceResetLinkFromImap({
        timeoutMs: options.mailboxWaitMs,
        subjectKeyword: options.subjectKeyword,
        receivedAfter: options.resetFlowStartedAt,
        recipientEmail: options.recipientEmail,
      })
    )
    : await retryTransientMailboxErrors(() =>
      waitForSalesforceResetLinkFromGraph({
        timeoutMs: options.mailboxWaitMs,
        subjectKeyword: options.subjectKeyword,
        receivedAfter: options.resetFlowStartedAt,
        recipientEmail: options.recipientEmail,
      })
    );

  if (/\/(?:ecommercevforcesite|promocash)\/login(?:\?|$)/i.test(fetchedLink) && !hasFrontLoginResetToken(fetchedLink)) {
    throw new Error(`Mailbox returned login URL instead of reset URL: ${fetchedLink}`);
  }

  return fetchedLink;
}

function hasFrontLoginResetToken(url: string): boolean {
  try {
    return Boolean(new URL(url).searchParams.get('c'));
  } catch {
    return /[?&]c=/i.test(url);
  }
}

// Detects whether IMAP mailbox settings are available for reset-link polling.
function hasImapConfig(): boolean {
  return Boolean(process.env.MAIL_IMAP_USERNAME?.trim() && process.env.MAIL_IMAP_PASSWORD?.trim());
}

function isTransientMailboxError(error: unknown): boolean {
  if (error instanceof AggregateError) {
    const nested = Array.from(error.errors ?? []);
    if (nested.length === 0) return false;
    return nested.some((entry) => isTransientMailboxError(entry));
  }
  const message = error instanceof Error ? error.message : String(error);
  return /ECONNRESET|Unexpected close|ETIMEDOUT|socket hang up|EAI_AGAIN|ECONNREFUSED|ENETUNREACH/i.test(message);
}

function formatMailboxError(error: unknown): string {
  if (error instanceof AggregateError) {
    const nested = Array.from(error.errors ?? []);
    if (nested.length === 0) return error.message || 'AggregateError (no nested errors)';
    return nested
      .map((entry, index) => {
        const msg = entry instanceof Error ? entry.message : String(entry);
        return `[${index + 1}] ${msg}`;
      })
      .join(' | ');
  }
  return error instanceof Error ? error.message : String(error);
}

async function retryTransientMailboxErrors<T>(operation: () => Promise<T>, attempts = 4): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isTransientMailboxError(error) || attempt === attempts) {
        throw new Error(
          `Mailbox fetch failed on attempt ${attempt}/${attempts}. Details: ${formatMailboxError(error)}`
        );
      }
      await delay(2000 * attempt);
    }
  }

  throw new Error(`Mailbox fetch failed after ${attempts} attempts. Details: ${formatMailboxError(lastError)}`);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Completes reset flow and confirms new password is actually set via reset form (new + confirm fields).
export async function applyNewPasswordFromResetPage(page: Page, newPassword: string): Promise<void> {
  if (page.isClosed()) {
    throw new Error('Reset flow page is already closed before applying new password.');
  }

  await page.waitForLoadState('domcontentloaded');

  const resetPageButton = page.getByRole('button', { name: /R(?:e|\u00e9)initialiser le mot de passe|Reset Password/i }).first();
  if (await resetPageButton.isVisible().catch(() => false)) {
    await resetPageButton.click();
  }

  const newPasswordInput = await findNewPasswordInput(page);
  const confirmPasswordInput = await findConfirmPasswordInput(page);

  if (!newPasswordInput || !confirmPasswordInput) {
    const title = await page.title().catch(() => '');
    const bodyText = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 300);
    throw new Error(
      `Reset link did not open a password-change form. URL: ${page.url()} | Title: ${title || '(empty)'} | ` +
        `Body: ${bodyText || '(empty or non-text content)'}`
    );
  }

  await enterPasswordValue(newPasswordInput, newPassword);
  await enterPasswordValue(confirmPasswordInput, newPassword);
  await confirmPasswordInput.blur();
  await expect(newPasswordInput).toHaveValue(newPassword, { timeout: 5000 });
  await expect(confirmPasswordInput).toHaveValue(newPassword, { timeout: 5000 });

  const confirmButton = page
    .getByRole('button', {
      name: /Changer le mot de passe|R(?:e|\u00e9)initialiser le mot de passe|Change Password|Enregistrer|Save|Valider|Submit/i,
    })
    .first();
  await expect(confirmButton).toBeEnabled({ timeout: 10000 });
  await confirmButton.click();

  const url = page.url();
  await pollUntil(
    async () => {
      const current = page.url();
      const loginErrorVisible = await page
        .getByText(/Please check your username and password|Nom d'utilisateur|mot de passe/i)
        .first()
        .isVisible()
        .catch(() => false);
      if (loginErrorVisible) return false;
      return current !== url;
    },
    {
      timeout: 20000,
      intervals: [500, 1000, 2000],
      message: 'Waiting for navigation after submitting new password.',
    }
  );
}

async function findNewPasswordInput(page: Page): Promise<Locator | null> {
  return waitForFirstVisible(
    page,
    page.getByLabel(/^\*?\s*Nouveau mot de passe$/i).first(),
    page.getByRole('textbox', { name: /^\*?\s*Nouveau mot de passe$/i }).first(),
    page.getByRole('textbox', { name: /^\*?\s*New Password$/i }).first(),
    page.getByLabel(/^\*?\s*New Password$/i).first(),
    page.locator('input[name="password"], input#password, input[type="password"]').first()
  );
}

async function findConfirmPasswordInput(page: Page): Promise<Locator | null> {
  return waitForFirstVisible(
    page,
    page.getByLabel(/Confirmer le nouveau mot de passe/i).first(),
    page.getByRole('textbox', { name: /Confirmer le nouveau mot de passe/i }).first(),
    page.getByRole('textbox', { name: /Confirm(?: New)? Password/i }).first(),
    page.getByLabel(/Confirm(?: New)? Password/i).first(),
    page.locator('input[name*="confirm" i], input#confirm_password, input[type="password"]').nth(1)
  );
}

async function waitForFirstVisible(page: Page, ...locators: Locator[]): Promise<Locator | null> {
  let match: Locator | null = null;
  await optionalOnTimeout('Candidate locators were not visible before timeout', () =>
    pollUntil(
      async () => {
        match = await firstVisible(...locators);
        return Boolean(match);
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for one candidate locator to become visible.',
      }
    )
  );

  return match;
}

async function enterPasswordValue(input: Locator, value: string): Promise<void> {
  await input.click();
  await input.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  await input.press('Backspace');
  await input.pressSequentially(value, { delay: 25 });
}

// Validates successful login/home redirection after password reset.
export async function verifyFrontLoggedInAfterReset(page: Page): Promise<void> {
  await dismissCookies(page, 5000);
  const loginError = page.getByText(/Please check your username and password|Nom d'utilisateur|mot de passe/i).first();
  await pollUntil(
    async () => {
      if (await loginError.isVisible().catch(() => false)) {
        throw new Error(`Front login rejected credentials. URL: ${page.url()}`);
      }
      const url = page.url();
      if (/\/lightning\/|\/promocash\/|\/home/i.test(url)) return true;
      const loggedInMarker = page.getByText(/Mon compte|D(?:e|\u00e9)connexion|Se d(?:e|\u00e9)connecter|Accueil/i).first();
      return loggedInMarker.isVisible().catch(() => false);
    },
    {
      timeout: 45000,
      intervals: [250, 500, 1000, 2000],
      message: 'Waiting for successful post-reset logged-in landing state.',
    }
  );
}

// Validates that expected user identity text appears in front header/account area.
export async function verifyFrontUserIdentity(page: Page, expectedUserName: string): Promise<void> {
  await dismissCookies(page, 5000);
  const pattern = new RegExp(escapeRegex(expectedUserName).replace(/\s+/g, '\\s+'), 'i');
  const firstName = expectedUserName.trim().split(/\s+/)[0] ?? expectedUserName;
  const firstNamePattern = new RegExp(`\\b${escapeRegex(firstName)}\\b`, 'i');
  await pollUntil(
    async () => {
      const textMatch = page.getByText(pattern).first();
      if (await textMatch.isVisible().catch(() => false)) return true;

      const accountMenu = page.getByRole('button', { name: pattern }).first();
      if (await accountMenu.isVisible().catch(() => false)) return true;

      const firstNameAccountMenu = page.getByRole('button', { name: firstNamePattern }).first();
      if (await firstNameAccountMenu.isVisible().catch(() => false)) return true;

      const accountLink = page.getByRole('link', { name: pattern }).first();
      if (await accountLink.isVisible().catch(() => false)) return true;

      const welcomeFirstName = page.getByText(new RegExp(`Bienvenue\\s+${escapeRegex(firstName)}\\b`, 'i')).first();
      return welcomeFirstName.isVisible().catch(() => false);
    },
    {
      timeout: 30000,
      intervals: [250, 500, 1000, 2000],
      message: `Waiting for expected front user identity "${expectedUserName}" to be visible.`,
    }
  );
}

// Logs out from front channel (best-effort).
export async function logoutFromFront(page: Page): Promise<void> {
  await dismissCookies(page, 5000);
  let logoutControl = await firstVisible(
    page.getByRole('link', { name: /Se d(?:e|\u00e9)connecter|D(?:e|\u00e9)connexion|Logout|Log out/i }).first(),
    page.getByRole('button', { name: /Se d(?:e|\u00e9)connecter|D(?:e|\u00e9)connexion|Logout|Log out/i }).first()
  );

  if (!logoutControl) {
    const profileMenu = await pickVisible(
      page.getByRole('button', { name: /Profil utilisateur|Profile|Mon compte|Compte/i }).first(),
      page.getByText(/Profil utilisateur|Profile|Mon compte|Compte/i).first()
    );
    await profileMenu.click();
    logoutControl = await waitForFirstVisible(
      page,
      page.getByRole('link', { name: /Se d(?:e|\u00e9)connecter|D(?:e|\u00e9)connexion|Logout|Log out/i }).first(),
      page.getByRole('button', { name: /Se d(?:e|\u00e9)connecter|D(?:e|\u00e9)connexion|Logout|Log out/i }).first()
    );
  }

  if (!logoutControl) {
    throw new Error(`Unable to find front logout control after opening profile menu. URL: ${page.url()}`);
  }
  await logoutControl.click();
}

// Opens the customer front channel before credential login, avoiding Salesforce setup/BO URLs.
export async function openFrontLoginStart(page: Page, frontBaseUrl: string): Promise<void> {
  await gotoFrontWithNavigationRaceRecovery(page, frontBaseUrl);
  await dismissCookies(page, 5000);

  const url = page.url();
  if (/\/lightning\/|salesforce\.com\/setup|\/secur\/frontdoor\.jsp/i.test(url)) {
    throw new Error(`Expected customer front URL before login, but landed on Salesforce/BO URL: ${url}`);
  }
}

async function gotoFrontWithNavigationRaceRecovery(page: Page, url: string): Promise<void> {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    return;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const currentUrl = page.url();
    const isSameTarget = sameUrlIgnoringTrailingSlash(currentUrl, url);
    const isNavigationRace = /interrupted by another navigation|ERR_ABORTED/i.test(message);
    if (!isNavigationRace || !isSameTarget) throw error;

    await page.waitForLoadState('domcontentloaded').catch(() => undefined);
  }
}

function sameUrlIgnoringTrailingSlash(actual: string, expected: string): boolean {
  try {
    const actualUrl = new URL(actual);
    const expectedUrl = new URL(expected);
    actualUrl.pathname = actualUrl.pathname.replace(/\/+$/, '');
    expectedUrl.pathname = expectedUrl.pathname.replace(/\/+$/, '');
    return actualUrl.toString() === expectedUrl.toString();
  } catch {
    return actual.replace(/\/+$/, '') === expected.replace(/\/+$/, '');
  }
}

// Signs in from Front with provided email/password (best-effort generic selectors).
export async function signInFromFront(page: Page, email: string, password: string): Promise<void> {
  await dismissCookies(page, 5000);
  const signInLink = page.getByRole('link', { name: /Se connecter|Sign in|Connexion/i }).first();
  if (await signInLink.isVisible().catch(() => false)) {
    await signInLink.click();
  }

  const usernameInput = await pickVisible(
    page.locator('input[name="username"], input#username').first(),
    page.getByRole('textbox', { name: /E-?mail|Email|Identifiant|Username/i }).first(),
    page.locator('input[type="email"], input[name*="user"], input[name*="email"]').first()
  );
  await expect(usernameInput).toBeVisible({ timeout: 15000 });
  await usernameInput.click();
  await usernameInput.fill(email);
  await expect(usernameInput).toHaveValue(email, { timeout: 5000 });

  const passwordInput = page
    .locator('input[name="password"], input#password, input[type="password"]')
    .first();
  await expect(passwordInput).toBeVisible({ timeout: 15000 });
  await passwordInput.fill(password);
  await expect(passwordInput).toHaveValue(password, { timeout: 5000 });

  const submit = await pickVisible(
    page.getByRole('button', { name: /Log In to Sandbox|Se connecter|Connexion|Login|Sign in/i }).first(),
    page.locator('input[type="submit"]').first()
  );
  await submit.click();

  const loginFormStillVisible = page.locator('input[name="username"], input#username').first();
  await pollUntil(() => loginFormStillVisible.isVisible().catch(() => false), {
    timeout: 20000,
    intervals: [500, 1000, 2000],
    message: 'Waiting to leave login form after submit.',
    expected: false,
  });
}

// Picks the first visible locator among candidates, falling back to the first candidate.
async function pickVisible<T extends { isVisible: (...args: unknown[]) => Promise<boolean> }>(...locators: T[]): Promise<T> {
  for (const locator of locators) {
    if (await locator.isVisible().catch(() => false)) return locator;
  }
  if (locators.length === 0) {
    throw new Error('No locator candidates were provided.');
  }
  return locators[0];
}

// Escapes text for safe regex construction.
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
