import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { warnOnFailure } from './soft-failure.util';
import { delay } from './wait.util';

// Starts login-as from a setup user page and returns the page that initiated the click.
// If the session is already active or we are not on setup, this is a no-op.
export async function clickLoginAsCurrentUserRecord(page: Page): Promise<Page> {
  if (await isLoginAsSessionVisible(page)) {
    return page;
  }

  if (!isSetupUrl(page.url())) {
    return page;
  }

  await waitForSetupLoginControl(page, 60000);
  const pagesBeforeClick = new Set(page.context().pages().filter((p) => !p.isClosed()));

  let clicked = false;
  for (let attempt = 1; attempt <= 3; attempt++) {
    clicked = await clickLoginFromSetupUserDetailFrame(page);
    if (!clicked) {
      clicked = await clickLoginAsControlIfPresent(page);
    }

    if (!clicked) {
      if (attempt < 3) {
        await waitForSetupLoginControl(page, 20000);
        await delay(1000);
        continue;
      }

      throw new Error('Could not find Login control (setup iframe or page-level Login/Connexion).');
    }

    if (!page.isClosed()) {
      await waitForPageReadyState(page, 15000, 'Waiting for page readiness after clicking Login/Connexion.');
    }

    if (await waitForLoginAsTransitionToStart(page, pagesBeforeClick, 6000)) {
      return page;
    }

    if (attempt < 2 && (await isSetupLoginControlVisible(page))) {
      await delay(500);
      continue;
    }

    break;
  }

  if (await setupLoginControlRemainsVisible(page, 5000)) {
    throw new Error('Salesforce Login-As click did not start a session; the setup Login/Connexion control is still visible.');
  }

  return page;
}

// Waits for the target login-as session tab/page to appear, then brings it to front once ready.
export async function waitForLoginAsSession(page: Page, timeout: number): Promise<Page> {
  let readyPage: Page | null = null;
  await expect
    .poll(
      async () => {
        readyPage = await findLoginAsPage(page.context(), page);
        return !!readyPage;
      },
      {
        timeout,
        intervals: [300, 600, 1000, 1500, 2500],
        message: 'Waiting for Salesforce Login-As session page to become available.',
      }
    )
    .toBe(true);

  if (readyPage) {
    if (!readyPage.isClosed()) {
      await readyPage.bringToFront();
    }
    await waitForPageReadyState(readyPage, 15000, 'Waiting for Login-As page to reach interactive/complete state.');
    return readyPage;
  }

  throw new Error('Login-as session was not detected in any open page.');
}

// Exits the current login-as session and waits for the logout-as control to disappear.
export async function logoutLoginAsSession(page: Page): Promise<void> {
  const logoutAsLink = page
    .getByRole('link', { name: /Se d.*connecter en tant que|Log out as|Logout as/i })
    .first();
  if (!(await logoutAsLink.isVisible().catch(() => false))) return;

  await logoutAsLink.click();
  await expect(logoutAsLink).toHaveCount(0, { timeout: 30000 });
}

// Best-effort suite cleanup so a failed test does not leave the shared Salesforce session delegated.
export async function cleanupLoginAsSessions(context: BrowserContext): Promise<void> {
  const pages = context.pages().filter((p) => !p.isClosed());

  for (const page of pages) {
    await warnOnFailure(`Failed to clean up Salesforce login-as session on ${page.url()}`, async () => {
      if (page.isClosed()) return;
      await page.bringToFront();
      await waitForPageReadyState(page, 10000, 'Waiting for page readiness before login-as cleanup.');
      await logoutLoginAsSession(page);
    });
  }
}

// Polls for the setup Login/Connexion control to render either on the main page or inside setup iframes.
async function waitForSetupLoginControl(page: Page, timeoutMs: number): Promise<void> {
  await expect
    .poll(
      async () => {
        if (await isLoginAsSessionVisible(page)) return true;
        if (!isSetupUrl(page.url())) return true;

        const pageButton = page.getByRole('button', { name: /^Login$|^Connexion$/i }).first();
        if (await pageButton.isVisible().catch(() => false)) return true;
        const pageLink = page.getByRole('link', { name: /^Login$|^Connexion$/i }).first();
        if (await pageLink.isVisible().catch(() => false)) return true;

        for (const frame of page.frames()) {
          const loginInput = frame.locator('input[name="login"]').first();
          if (await loginInput.isVisible().catch(() => false)) return true;

          const frameButton = frame.getByRole('button', { name: /^Login$|^Connexion$/i }).first();
          if (await frameButton.isVisible().catch(() => false)) return true;
          const frameLink = frame.getByRole('link', { name: /^Login$|^Connexion$/i }).first();
          if (await frameLink.isVisible().catch(() => false)) return true;
        }

        return false;
      },
      {
        timeout: timeoutMs,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for setup Login/Connexion control (page or iframe) to become available.',
      }
    )
    .toBeTruthy();
}

// Detects whether current page already reflects an active login-as state.
async function isLoginAsSessionVisible(page: Page): Promise<boolean> {
  const connectedText = page.getByText(/Connect.*en tant que|Logged in as/i).first();
  const logoutAsLink = page.getByRole('link', { name: /Se d.*connecter en tant que|Log out as|Logout as/i }).first();
  const url = page.url();
  const recsessionLanding = /\/visualforce\/recsession/i.test(url);
  const leftSetupShell = /\/lightning\//i.test(url) && !isSetupUrl(url);
  return (
    (await connectedText.isVisible().catch(() => false)) ||
    (await logoutAsLink.isVisible().catch(() => false)) ||
    recsessionLanding ||
    leftSetupShell
  );
}

// Scans open browser pages and returns the first page that appears to be in a login-as session.
async function findLoginAsPage(context: BrowserContext, preferredPage?: Page): Promise<Page | null> {
  if (preferredPage && !preferredPage.isClosed() && (await isLoginAsSessionVisible(preferredPage))) {
    return preferredPage;
  }

  const pages = context.pages().filter((p) => !p.isClosed());
  for (const p of pages) {
    if (p === preferredPage) continue;
    if (await hasLoginAsIndicator(p)) return p;
  }
  return null;
}

// Clicks the setup Login control in the user-detail iframe row when available.
async function clickLoginFromSetupUserDetailFrame(page: Page): Promise<boolean> {
  for (const frame of page.frames()) {
    const userDetailRow = frame.getByRole('row', { name: /User Detail.*Edit.*Sharing.*Reset Password.*Login/i }).first();
    const inUserDetail = await userDetailRow.isVisible({ timeout: 3000 }).catch(() => false);
    if (!inUserDetail) continue;

    const loginControl = await firstVisibleLoginControl([
      userDetailRow.locator('input[name="login"]').first(),
      userDetailRow.getByRole('button', { name: /^Login$|^Connexion$/i }).first(),
      userDetailRow.getByRole('link', { name: /^Login$|^Connexion$/i }).first(),
    ]);
    if (!loginControl) continue;

    try {
      await loginControl.scrollIntoViewIfNeeded();
    } catch (error) {
      console.warn(`clickLoginFromSetupUserDetailFrame: scrollIntoViewIfNeeded failed. Cause: ${String(error)}`);
    }
    await dismissSessionEndedDialogIfPresent(page);

    try {
      await loginControl.click({ timeout: 10000 });
    } catch (error) {
      const message = String(error);
      const blockedByOverlay = /intercepts pointer events|Timeout.*click/i.test(message);
      if (!blockedByOverlay) throw error;

      await dismissSessionEndedDialogIfPresent(page);
      await loginControl.click({ timeout: 10000 });
    }
    return true;
  }

  return false;
}

async function hasLoginAsIndicator(page: Page): Promise<boolean> {
  const connectedText = page.getByText(/Connect.*en tant que|Logged in as/i).first();
  const logoutAsLink = page.getByRole('link', { name: /Se d.*connecter en tant que|Log out as|Logout as/i }).first();
  return (
    (await connectedText.isVisible().catch(() => false)) ||
    (await logoutAsLink.isVisible().catch(() => false)) ||
    /\/visualforce\/recsession/i.test(page.url())
  );
}

// Dismisses Salesforce "Your session has ended" modal if it blocks interactions.
async function dismissSessionEndedDialogIfPresent(page: Page): Promise<void> {
  const endedDialog = page.getByRole('dialog', { name: /Your session has ended/i }).first();
  if (!(await endedDialog.isVisible().catch(() => false))) return;

  const returnToPage = endedDialog.getByRole('button', { name: /Return to Page/i }).first();
  const loginAgain = endedDialog.getByRole('button', { name: /^Log In$/i }).first();

  if (await returnToPage.isVisible().catch(() => false)) {
    await warnOnFailure('Failed to click "Return to Page" while dismissing ended login-as session dialog', () =>
      returnToPage.click()
    );
  } else if (await loginAgain.isVisible().catch(() => false)) {
    await warnOnFailure('Failed to click "Log In" while dismissing ended login-as session dialog', () =>
      loginAgain.click()
    );
  } else {
    await warnOnFailure('Failed to press Escape while dismissing ended login-as session dialog', () =>
      page.keyboard.press('Escape')
    );
  }

  await warnOnFailure('Ended login-as session dialog did not disappear after dismissal attempt', () =>
    expect(endedDialog).toHaveCount(0, { timeout: 10000 })
  );
}

// Fallback click strategy for Login/Connexion controls across page and iframe contexts.
async function clickLoginAsControlIfPresent(page: Page): Promise<boolean> {
  const names = /^Login$|^Connexion$/i;
  const pageInput = page.locator('input[name="login"]').first();
  if (await pageInput.isVisible({ timeout: 2500 }).catch(() => false)) {
    await pageInput.click();
    return true;
  }

  const pageButton = page.getByRole('button', { name: names }).first();
  if (await pageButton.isVisible({ timeout: 2500 }).catch(() => false)) {
    await pageButton.click();
    return true;
  }

  const pageLink = page.getByRole('link', { name: names }).first();
  if (await pageLink.isVisible({ timeout: 1500 }).catch(() => false)) {
    await pageLink.click();
    return true;
  }

  for (const frame of page.frames()) {
    const frameInput = frame.locator('input[name="login"]').first();
    if (await frameInput.isVisible({ timeout: 2500 }).catch(() => false)) {
      await frameInput.click();
      return true;
    }

    const frameButton = frame.getByRole('button', { name: names }).first();
    if (await frameButton.isVisible({ timeout: 1000 }).catch(() => false)) {
      await frameButton.click();
      return true;
    }
    const frameLink = frame.getByRole('link', { name: names }).first();
    if (await frameLink.isVisible({ timeout: 1000 }).catch(() => false)) {
      await frameLink.click();
      return true;
    }
  }

  return false;
}

async function firstVisibleLoginControl(locators: Locator[]): Promise<Locator | null> {
  for (const locator of locators) {
    if (await locator.isVisible({ timeout: 1000 }).catch(() => false)) return locator;
  }
  return null;
}

async function waitForLoginAsTransitionToStart(
  page: Page,
  pagesBeforeClick: Set<Page>,
  timeoutMs: number
): Promise<boolean> {
  return expect
    .poll(
      async () => {
        if (!page.isClosed() && (await hasLoginAsIndicator(page))) return true;

        const newPages = page.context().pages().filter((p) => !p.isClosed() && !pagesBeforeClick.has(p));
        for (const newPage of newPages) {
          if (await isLoginAsSessionVisible(newPage)) return true;
        }

        return false;
      },
      {
        timeout: timeoutMs,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for Salesforce Login-As transition to start.',
      }
    )
    .toBe(true)
    .then(() => true)
    .catch(() => false);
}

async function isSetupLoginControlVisible(page: Page): Promise<boolean> {
  if (page.isClosed() || !isSetupUrl(page.url())) return false;

  const names = /^Login$|^Connexion$/i;
  const pageButton = page.getByRole('button', { name: names }).first();
  if (await pageButton.isVisible().catch(() => false)) return true;
  const pageLink = page.getByRole('link', { name: names }).first();
  if (await pageLink.isVisible().catch(() => false)) return true;

  for (const frame of page.frames()) {
    const loginInput = frame.locator('input[name="login"]').first();
    if (await loginInput.isVisible().catch(() => false)) return true;
    const frameButton = frame.getByRole('button', { name: names }).first();
    if (await frameButton.isVisible().catch(() => false)) return true;
    const frameLink = frame.getByRole('link', { name: names }).first();
    if (await frameLink.isVisible().catch(() => false)) return true;
  }

  return false;
}

async function setupLoginControlRemainsVisible(page: Page, timeoutMs: number): Promise<boolean> {
  return expect
    .poll(() => isSetupLoginControlVisible(page), {
      timeout: timeoutMs,
      intervals: [250, 500, 1000],
      message: 'Checking whether the setup Login/Connexion control remained visible after click.',
    })
    .toBe(true)
    .then(() => true)
    .catch(() => false);
}

// Identifies Salesforce setup URLs where login-as controls are expected.
function isSetupUrl(url: string): boolean {
  return /\/lightning\/setup\//i.test(url) || /salesforce-setup\.com/i.test(url);
}

// Waits until the page reaches interactive/complete readiness after Salesforce async transitions.
async function waitForPageReadyState(page: Page, timeout: number, message: string): Promise<void> {
  if (page.isClosed()) return;

  await expect
    .poll(
      async () => {
        if (page.isClosed()) return false;
        return page
          .evaluate(() => {
            const state = document.readyState;
            return state === 'interactive' || state === 'complete';
          })
          .catch(() => false);
      },
      {
        timeout,
        intervals: [200, 400, 800, 1200, 2000],
        message,
      }
    )
    .toBe(true);
}

