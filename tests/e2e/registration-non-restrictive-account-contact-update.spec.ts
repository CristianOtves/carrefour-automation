import { test } from '../../src/fixtures/test-fixtures';
import { AuthPage } from '../../src/pages/auth.page';
import { HomePage } from '../../src/pages/home.page';
import { RegistrationAccountPage } from '../../src/pages/registration-account.page';
import { RegistrationCompanyPage } from '../../src/pages/registration-company.page';
import { RegistrationContactPage } from '../../src/pages/registration-contact.page';
import { RegistrationReviewPage } from '../../src/pages/registration-review.page';
import {
  closeAppLauncherIfOpen,
  ensureAuthenticated,
  searchAndOpenAccount,
  type VerificationRow,
} from '../../src/utils/sf-registration-verification.util';
import {
  openFirstAssociatedContact,
  updateAccountFieldsAndVerify,
  updateContactFieldsAndVerify,
} from '../../src/utils/sf-account-contact-update.util';
import { writeRegistrationOutput } from '../../src/utils/registration-output.util';
import { createBddSteps } from './support/bdd-steps.util';
import {
  assertNoVerificationMismatches,
  attachSetupDiagnosticsArtifacts,
  attachVerificationSummary,
  requireEnv,
} from './support/spec-reporting.util';

test.describe('Guest Non-Restrictive Registration Account/Contact Update', () => {
  test.describe.configure({ timeout: 7 * 60 * 1000 });

  test('E2E non-restrictive registration followed by account and contact updates', async ({
    page,
    guestRegistrationData,
    accountContactUpdateData,
  }) => {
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
    const rows: VerificationRow[] = [];

    await Given('a guest user starts non-restrictive registration', async () => {
      await homePage.goto();
      await homePage.dismissCookies();
      await homePage.openSignIn();
      await authPage.dismissCookies();
      await authPage.openCreateAccount();
      await authPage.dismissCookies();
    });

    await When('the user submits account and company details', async () => {
      await registrationAccountPage.selectLegalForm();
      await registrationAccountPage.fillAccountDetails(guestRegistrationData.account);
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
    });

    await Then('the account fields are updated and saved successfully', async () => {
      await updateAccountFieldsAndVerify(page, accountContactUpdateData.account, rows);
    });

    await And('the associated contact fields are updated and saved successfully', async () => {
      await openFirstAssociatedContact(page);
      await updateContactFieldsAndVerify(page, accountContactUpdateData.contact, rows);
    });

    const summary = await attachVerificationSummary(rows);
    assertNoVerificationMismatches(rows, summary);
  });
});
