import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { loginToSalesforceViaSoapFrontdoor } from '../src/utils/salesforce-soap-auth.util';

const authFile = path.resolve(__dirname, '../playwright/.auth/sf-user.json');

test('authenticate Salesforce user and save storage state', async ({ page }) => {
  const homeUrl = process.env.SF_HOME_URL;

  if (!homeUrl) {
    throw new Error('Missing Salesforce auth env vars. Required: SF_HOME_URL.');
  }

  await loginToSalesforceViaSoapFrontdoor(page);

  await page.goto(homeUrl);
  await expect
    .poll(async () => !(await isOnLogin(page)), {
      timeout: 60000,
      intervals: [1000, 2000, 3000],
      message: 'Validating authenticated session on SF home',
    })
    .toBeTruthy();

  await fs.promises.mkdir(path.dirname(authFile), { recursive: true });
  await page.context().storageState({ path: authFile });
});

// Returns a boolean result for 'isOnLogin'.
async function isOnLogin(page: import('@playwright/test').Page): Promise<boolean> {
  const url = page.url();
  if (/my\.salesforce\.com\/\?ec=|login/i.test(url)) return true;
  return page.getByRole('textbox', { name: /username/i }).isVisible().catch(() => false);
}
