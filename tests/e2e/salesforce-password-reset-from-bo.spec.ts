import { test } from '../../src/fixtures/test-fixtures';
import { closeAppLauncherIfOpen, ensureAuthenticated } from '../../src/utils/sf-registration-verification.util';
import {
  applyNewPasswordFromResetPage,
  clickAfficherUtilisateurClient,
  loginAsFromBoAndVerifyConnectedMode,
  logoutFromFront,
  openContactByEmailContains,
  readDisplayedEmail,
  resolveResetLink,
  signInFromFront,
  triggerResetPasswordFromBo,
  verifyFrontLoggedInAfterReset,
  verifyFrontUserIdentity,
} from '../../src/utils/sf-password-reset.util';
import { createBddSteps } from './support/bdd-steps.util';
import { attachSetupDiagnosticsArtifacts, requireEnv } from './support/spec-reporting.util';

test.describe('Salesforce BO Password Reset - Contact User', () => {
  test.describe.configure({ timeout: 12 * 60 * 1000 });

  test('reset password from BO contact flow and validate front + connected mode', async ({ page, guestRegistrationData }) => {
    const { Given, When, Then, And } = createBddSteps((title, body) => test.step(title, body));

    const sfHomeUrl = requireEnv('SF_HOME_URL');
    const frontBaseUrl = process.env.SF_FRONT_BASE_URL?.trim() || process.env.BASE_URL?.trim() || sfHomeUrl;
    const newPassword = requireEnv('SF_NEW_PASSWORD');
    const subjectKeyword = process.env.SF_RESET_MAIL_SUBJECT_KEYWORD?.trim() || 'reset';
    const mailboxWaitMs = Number(process.env.SF_RESET_MAIL_WAIT_MS ?? '180000');
    const emailContains =
      process.env.SF_RESET_CONTACT_EMAIL_CONTAINS?.trim() ||
      guestRegistrationData.contact.email.split('@')[0] ||
      'shrirang.patherwalkar';
    const expectedFrontUserName =
      process.env.SF_RESET_EXPECTED_FRONT_USER_NAME?.trim() ||
      `${guestRegistrationData.contact.firstName} ${guestRegistrationData.contact.lastName}`;

    let contactEmail = guestRegistrationData.contact.email;
    let boPageAfterReset = page;

    await Given('Salesforce home URL is configured and the test authenticates to BO', async () => {
      try {
        await ensureAuthenticated(page, sfHomeUrl);
        await closeAppLauncherIfOpen(page);
      } catch (error) {
        await attachSetupDiagnosticsArtifacts(page, 'sf-authentication', error);
        throw error;
      }
    });

    await When('the target contact is opened and customer user view is displayed', async () => {
      await openContactByEmailContains(page, emailContains);
      await clickAfficherUtilisateurClient(page);
    });

    const resetFlowStartedAt = new Date();

    await And('the BO user triggers reset password and confirmation', async () => {
      await triggerResetPasswordFromBo(page);
      const displayedEmail = await readDisplayedEmail(page);
      if (displayedEmail) {
        contactEmail = displayedEmail;
      }
    });

    const resetLink = await test.step('retrieve reset link (manual env link or mailbox polling)', async () => {
      return resolveResetLink({
        resetFlowStartedAt,
        subjectKeyword,
        mailboxWaitMs,
      });
    });

    await Then('the reset link opens password reset page and new password is applied', async () => {
      await page.goto(resetLink, { waitUntil: 'domcontentloaded' });
      await applyNewPasswordFromResetPage(page, newPassword);
      await verifyFrontLoggedInAfterReset(page);
      await verifyFrontUserIdentity(page, expectedFrontUserName);
    });

    await And('front login works with the new password after logout', async () => {
      await logoutFromFront(page);
      await page.goto(frontBaseUrl, { waitUntil: 'domcontentloaded' });
      await signInFromFront(page, contactEmail, newPassword);
      await verifyFrontLoggedInAfterReset(page);
      await verifyFrontUserIdentity(page, expectedFrontUserName);
    });

    await And('BO login-as from contact confirms connected mode', async () => {
      await logoutFromFront(page);
      await ensureAuthenticated(page, sfHomeUrl);
      await closeAppLauncherIfOpen(page);
      await openContactByEmailContains(page, emailContains);
      boPageAfterReset = page;
      await loginAsFromBoAndVerifyConnectedMode(boPageAfterReset);
    });
  });
});
