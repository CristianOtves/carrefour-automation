import { expect, test } from '@playwright/test';
import { waitForSalesforceResetLinkFromGraph } from '../../src/utils/sf-reset-email.util';

test.describe('Salesforce Password Reset', () => {
  test.describe.configure({ timeout: 8 * 60 * 1000 });

  test('reset Salesforce password from mailbox email link', async ({ page }) => {
    const loginUrl = requiredEnv('SF_LOGIN_URL');
    const sfUsername = requiredEnv('SF_USERNAME');
    const newPassword = requiredEnv('SF_NEW_PASSWORD');
    const confirmPassword = process.env.SF_NEW_PASSWORD_CONFIRM?.trim() || newPassword;
    const subjectKeyword = process.env.SF_RESET_MAIL_SUBJECT_KEYWORD?.trim() || 'reset';
    const mailboxWaitMs = Number(process.env.SF_RESET_MAIL_WAIT_MS ?? '180000');
    const resetFlowStartedAt = new Date();

    await test.step('Open Salesforce login and request reset email', async () => {
      await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });

      const forgotPasswordLink = page.getByRole('link', { name: /forgot your password|forgot password/i });
      await forgotPasswordLink.click();

      const usernameInput = page.getByRole('textbox', { name: /username/i });
      await usernameInput.fill(sfUsername);

      const sendEmailButton = page.getByRole('button', { name: /continue|submit|send/i }).first();
      await sendEmailButton.click();

      await expect(page.getByText(/check your email|email has been sent|we've sent/i)).toBeVisible({ timeout: 30000 });
    });

    const resetLink = await test.step('Poll mailbox and capture reset link', async () => {
      return await waitForSalesforceResetLinkFromGraph({
        timeoutMs: mailboxWaitMs,
        subjectKeyword,
        receivedAfter: resetFlowStartedAt,
      });
    });

    await test.step('Open reset link and set new password', async () => {
      await page.goto(resetLink, { waitUntil: 'domcontentloaded' });

      const newPasswordInput = page.locator('#new_password, input[name*="new"], input[type="password"]').first();
      const confirmPasswordInput = page
        .locator('#confirm_password, input[name*="confirm"], input[type="password"]')
        .nth(1)
        .or(page.locator('#confirm_password, input[name*="confirm"]'));

      await newPasswordInput.fill(newPassword);

      const confirmCount = await confirmPasswordInput.count();
      if (confirmCount > 0) {
        await confirmPasswordInput.first().fill(confirmPassword);
      } else {
        const allPasswordInputs = page.locator('input[type="password"]');
        await allPasswordInputs.nth(1).fill(confirmPassword);
      }

      const changeButton = page.getByRole('button', { name: /change password|save|reset password|submit/i }).first();
      await changeButton.click();
    });

    await test.step('Verify reset confirmation message', async () => {
      await expect(page.getByText(/password (has been )?changed|successfully updated|can now log in/i)).toBeVisible({
        timeout: 45000,
      });
    });
  });
});

// Reads required env value with a clear test setup error when missing.
function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}
