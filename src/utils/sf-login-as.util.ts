import { expect, type BrowserContext, type Page } from '@playwright/test';

// Runs the 'clickLoginAsCurrentUserRecord' workflow.
export async function clickLoginAsCurrentUserRecord(page: Page): Promise<Page> {
  if (await isLoginAsSessionVisible(page)) {
    return page;
  }

  if (!isSetupUrl(page.url())) {
    return page;
  }

  await waitForSetupLoginControl(page, 30000);

  let clicked = await clickLoginFromSetupUserDetailFrame(page);
  if (!clicked) {
    clicked = await clickLoginAsControlIfPresent(page);
  }

  if (!clicked) {
    throw new Error('Could not find Login control (setup iframe or page-level Login/Connexion).');
  }

  if (!page.isClosed()) {
    await page.waitForLoadState('domcontentloaded').catch(() => {});
  }

  return page;
}

// Runs the 'waitForLoginAsSession' workflow.
export async function waitForLoginAsSession(page: Page, timeout: number): Promise<Page> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const readyPage = await findLoginAsPage(page.context());
    if (readyPage) {
      await readyPage.bringToFront().catch(() => {});
      await readyPage.waitForLoadState('domcontentloaded').catch(() => {});
      return readyPage;
    }
    await page.waitForTimeout(400);
  }
  throw new Error('Login-as session was not detected in any open page.');
}

// Runs the 'waitForSetupLoginControl' workflow.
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
      { timeout: timeoutMs }
    )
    .toBeTruthy();
}

// Returns a boolean result for 'isLoginAsSessionVisible'.
async function isLoginAsSessionVisible(page: Page): Promise<boolean> {
  const connectedText = page.getByText(/Connect.*en tant que|Logged in as/i).first();
  const logoutAsLink = page.getByRole('link', { name: /Se d.*connecter en tant que|Log out as|Logout as/i }).first();
  const url = page.url();
  const leftSetupShell = /\/lightning\//i.test(url) && !/\/lightning\/setup\//i.test(url);
  return (
    (await connectedText.isVisible().catch(() => false)) ||
    (await logoutAsLink.isVisible().catch(() => false)) ||
    leftSetupShell
  );
}

// Returns the result of 'findLoginAsPage'.
async function findLoginAsPage(context: BrowserContext): Promise<Page | null> {
  const pages = context.pages().filter((p) => !p.isClosed());
  for (const p of pages) {
    if (await isLoginAsSessionVisible(p)) return p;
  }
  return null;
}

// Runs the 'clickLoginFromSetupUserDetailFrame' workflow.
async function clickLoginFromSetupUserDetailFrame(page: Page): Promise<boolean> {
  for (const frame of page.frames()) {
    const userDetailRow = frame.getByRole('row', { name: /User Detail.*Edit.*Sharing.*Reset Password.*Login/i }).first();
    const inUserDetail = await userDetailRow.isVisible({ timeout: 3000 }).catch(() => false);
    if (!inUserDetail) continue;

    const loginInput = userDetailRow.locator('input[name="login"]').first();
    const hasLogin = await loginInput.isVisible({ timeout: 10000 }).catch(() => false);
    if (!hasLogin) continue;

    await loginInput.scrollIntoViewIfNeeded().catch(() => {});
    await loginInput.click({ timeout: 10000 });
    return true;
  }

  return false;
}

// Runs the 'clickLoginAsControlIfPresent' workflow.
async function clickLoginAsControlIfPresent(page: Page): Promise<boolean> {
  const names = /^Login$|^Connexion$/i;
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

// Returns a boolean result for 'isSetupUrl'.
function isSetupUrl(url: string): boolean {
  return /\/lightning\/setup\//i.test(url) || /salesforce-setup\.com/i.test(url);
}
