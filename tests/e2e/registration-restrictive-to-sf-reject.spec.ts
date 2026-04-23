import { test } from '../../src/fixtures/test-fixtures';
import { AuthPage } from '../../src/pages/auth.page';
import { HomePage } from '../../src/pages/home.page';
import { RegistrationAccountPage } from '../../src/pages/registration-account.page';
import { RegistrationCompanyPage } from '../../src/pages/registration-company.page';
import { RegistrationContactPage } from '../../src/pages/registration-contact.page';
import { RegistrationReviewPage } from '../../src/pages/registration-review.page';
import {
  assertAccountDetails,
  assertAssociatedContactDetails,
  assertPostRejectAccountDetails,
  assertRestrictiveAccountDetails,
  closeAppLauncherIfOpen,
  ensureAuthenticated,
  searchAndOpenAccount,
  type VerificationRow,
} from '../../src/utils/sf-registration-verification.util';
import { rejectAccountAsStoreDeliveryUser } from '../../src/utils/sf-restrictive-registration.util';
import { logoutLoginAsSession } from '../../src/utils/sf-login-as.util';
import { writeRegistrationOutput } from '../../src/utils/registration-output.util';
import { createBddSteps } from './support/bdd-steps.util';
import {
  assertNoVerificationMismatches,
  attachPng,
  attachSetupDiagnosticsArtifacts,
  attachVerificationSummary,
  currentUrl,
  requireEnv,
} from './support/spec-reporting.util';

test.describe('Guest Restrictive Registration To Salesforce Reject', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  test('E2E restrictive registration to Salesforce reject verification', async ({ page, guestRegistrationData }) => {
    const { Given, When, Then, And } = createBddSteps((title, body) => test.step(title, body));

    const homePage = new HomePage(page);
    const authPage = new AuthPage(page);
    const registrationAccountPage = new RegistrationAccountPage(page);
    const registrationCompanyPage = new RegistrationCompanyPage(page);
    const registrationContactPage = new RegistrationContactPage(page);
    const registrationReviewPage = new RegistrationReviewPage(page);

    const companyName = guestRegistrationData.company.company.denominationCommerciale;
    const contactEmail = guestRegistrationData.contact.email;
    const siret = guestRegistrationData.account.siret;
    const city = guestRegistrationData.account.city;
    const restrictiveStore = 'AGEN';
    const rows: VerificationRow[] = [];
    let accountRecordUrl = '';
    let rejectedSfPage = page;

    await Given('a guest user starts restrictive account registration', async () => {
      await homePage.goto();
      await homePage.dismissCookies();
      await homePage.openSignIn();
      await authPage.dismissCookies();
      await authPage.openCreateAccount();
      await authPage.dismissCookies();
    });

    await When('the user submits account and company details with AGEN store', async () => {
      await registrationAccountPage.selectLegalForm();
      await registrationAccountPage.fillAccountDetails({
        ...guestRegistrationData.account,
        preferredStore: restrictiveStore,
      });
      await registrationAccountPage.clickNext();

      await registrationCompanyPage.completeCompanyStep(guestRegistrationData.company);
      await registrationCompanyPage.clickNext();
    });

    await And('the user submits contact and review details', async () => {
      await registrationContactPage.completeContactStep(guestRegistrationData.contact);
      await registrationReviewPage.setNoMarketingConsent();
      await registrationReviewPage.acceptTermsAndSubmit();
      await registrationReviewPage.verifySuccessAndReturnHome();
    });

    await And('registration data is persisted for traceability', async () => {
      writeRegistrationOutput({
        createdAt: new Date().toISOString(),
        companyName,
        contactEmail,
        siret,
        city,
      });
    });

    await Given('Salesforce home URL is configured', async () => {
      try {
        requireEnv('SF_HOME_URL');
      } catch (error) {
        await attachSetupDiagnosticsArtifacts(page, 'sf-home-url-config', error);
        throw error;
      }
    });

    await When('the test authenticates to Salesforce', async () => {
      try {
        const homeUrl = requireEnv('SF_HOME_URL');
        await ensureAuthenticated(page, homeUrl);
        await closeAppLauncherIfOpen(page);
      } catch (error) {
        await attachSetupDiagnosticsArtifacts(page, 'sf-authentication', error);
        throw error;
      }
    });

    await And('the created account is opened by SIRET', async () => {
      await searchAndOpenAccount(page, companyName, siret);
      accountRecordUrl = currentUrl(page);
    });

    await Then('Salesforce account and associated contact match submitted values', async () => {
      await assertAccountDetails(page, companyName, siret, restrictiveStore, rows);
      await assertAssociatedContactDetails(page, contactEmail, companyName, rows);
    });

    await And('restrictive Salesforce fields match expected values', async () => {
      await assertRestrictiveAccountDetails(page, rows);
    });

    await And('the store delivery-contact user logs in and rejects the account', async () => {
      const rejectionResult = await rejectAccountAsStoreDeliveryUser(page, {
        storeName: restrictiveStore,
        accountRecordUrl,
      });
      rejectedSfPage = rejectionResult.sfPage;

      await attachPng('magasin-restrictif-creation-client-checked.png', rejectionResult.restrictifCreationClientScreenshot);
      await attachPng('before-demande-refusee-toggle.png', rejectionResult.beforeRejectScreenshot);
      await attachPng('after-demande-refusee-toggle.png', rejectionResult.afterRejectScreenshot);
      await attachPng('after-demande-refusee-save.png', rejectionResult.afterRejectSaveScreenshot);
    });

    await And('post-reject account fields remain unchanged for restrictive state', async () => {
      await assertPostRejectAccountDetails(rejectedSfPage, rows);
    });

    await And('the login-as session is closed cleanly', async () => {
      await logoutLoginAsSession(rejectedSfPage);
    });

    const summary = await attachVerificationSummary(rows);
    assertNoVerificationMismatches(rows, summary);
  });
});
