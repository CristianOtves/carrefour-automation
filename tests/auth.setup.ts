import { expect, test, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { loginToSalesforceViaSoapFrontdoor } from '../src/utils/salesforce-soap-auth.util';

const authFile = path.resolve(__dirname, '../playwright/.auth/sf-user.json');

test('authenticate Salesforce user and save storage state', async ({ page }, testInfo) => {
  const homeUrl = process.env.SF_HOME_URL;

  if (!homeUrl) {
    throw new Error('Missing Salesforce auth env vars. Required: SF_HOME_URL.');
  }

  await runAuthStep(
    'Authenticate using SOAP frontdoor',
    page,
    testInfo,
    async () => {
      await loginToSalesforceViaSoapFrontdoor(page);
    }
  );

  await runAuthStep(
    'Open Salesforce home and verify authenticated session',
    page,
    testInfo,
    async () => {
      await gotoSfHomeWithRecovery(page, homeUrl);
    }
  );

  await runAuthStep(
    'Persist authenticated storage state',
    page,
    testInfo,
    async () => {
      await fs.promises.mkdir(path.dirname(authFile), { recursive: true });
      await page.context().storageState({ path: authFile });
    }
  );
});
// Returns whether is on login conditions are satisfied.
async function isOnLogin(page: Page): Promise<boolean> {
  const url = page.url();
  if (/my\.salesforce\.com\/\?ec=|login/i.test(url)) return true;
  return page.getByRole('textbox', { name: /username/i }).isVisible().catch(() => false);
}

// Runs an auth setup step and enriches failures with diagnostic artifacts.
async function runAuthStep(stepName: string, page: Page, testInfo: TestInfo, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    await attachAuthDiagnostics(stepName, page, testInfo, error);
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`[auth.setup] Step failed: ${stepName}. ${reason}`);
  }
}

// Attaches JSON diagnostics and screenshot for setup failures.
async function attachAuthDiagnostics(stepName: string, page: Page, testInfo: TestInfo, error: unknown): Promise<void> {
  const diagnostics = {
    step: stepName,
    timestamp: new Date().toISOString(),
    currentUrl: page.url(),
    pageTitle: await page.title().catch(() => '<unavailable>'),
    checks: {
      isOnLogin: await isOnLogin(page).catch(() => true),
      hasUsernameTextbox: await page.getByRole('textbox', { name: /username/i }).isVisible().catch(() => false),
      hasGlobalHeader: await page.getByRole('navigation', { name: /Global Header/i }).first().isVisible().catch(() => false),
      hasSearchButton: await page.getByRole('button', { name: /Search|Rechercher/i }).first().isVisible().catch(() => false),
    },
    error: error instanceof Error ? { message: error.message, stack: error.stack } : { message: String(error) },
  };

  await testInfo.attach(`auth-setup-diagnostics-${slugify(stepName)}.json`, {
    body: JSON.stringify(diagnostics, null, 2),
    contentType: 'application/json',
  });

  const screenshot = await page.screenshot({ fullPage: true }).catch(() => null);
  if (screenshot) {
    await testInfo.attach(`auth-setup-diagnostics-${slugify(stepName)}.png`, {
      body: screenshot,
      contentType: 'image/png',
    });
  }
}

// Returns a filesystem-safe slug.
function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

// Navigates to SF home with resilience for transient Lightning redirect aborts.
async function gotoSfHomeWithRecovery(page: Page, homeUrl: string): Promise<void> {
  try {
    await page.goto(homeUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/ERR_ABORTED/i.test(message)) {
      throw error;
    }
  }

  await expect
    .poll(
      async () => {
        const url = page.url();
        const isLightningUrl = /\/lightning\//i.test(url);
        const onLogin = await isOnLogin(page);
        return isLightningUrl && !onLogin;
      },
      {
        timeout: 60000,
        intervals: [1000, 2000, 3000],
        message: 'Waiting for authenticated Salesforce Lightning home after redirect/interstitial transitions.',
      }
    )
    .toBe(true);
}

