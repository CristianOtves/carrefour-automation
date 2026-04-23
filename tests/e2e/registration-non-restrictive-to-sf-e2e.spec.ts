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
  assertNonRestrictiveAccountDetails,
  closeAppLauncherIfOpen,
  ensureAuthenticated,
  searchAndOpenAccount,
  type VerificationRow,
} from '../../src/utils/sf-registration-verification.util';
import {
  openMagasinsTab,
  switchToAllListView,
  verifyMagasinRestrictifCreationClientState,
} from '../../src/utils/sf-contact-request-verification.util';
import { writeRegistrationOutput } from '../../src/utils/registration-output.util';
import { createBddSteps } from './support/bdd-steps.util';
import {
  assertNoVerificationMismatches,
  attachPng,
  attachVerificationSummary,
  requireEnv,
} from './support/spec-reporting.util';

test.describe('Guest Non-Restrictive Registration To Salesforce', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  test('E2E non-restrictive registration to Salesforce verification', async ({ page, guestRegistrationData }) => {
    const { Given, When, Then, And } = createBddSteps((title, body) => test.step(title, body));

    const homePage = new HomePage(page);
    const authPage = new AuthPage(page);
    const registrationAccountPage = new RegistrationAccountPage(page);
    const registrationCompanyPage = new RegistrationCompanyPage(page);
    const registrationContactPage = new RegistrationContactPage(page);
    const registrationReviewPage = new RegistrationReviewPage(page);

    const companyName = guestRegistrationData.company.company.denominationCommerciale;
    const contactEmail = guestRegistrationData.contact.email;
    const contactFirstName = guestRegistrationData.contact.firstName;
    const contactLastName = guestRegistrationData.contact.lastName;
    const nonRestrictiveStore = 'BOULOGNE';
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
      // Handles write registration output for the current workflow.
      writeRegistrationOutput({
        createdAt: new Date().toISOString(),
        companyName,
        contactEmail,
        siret,
        city,
      });
    });

    await Given('Salesforce home URL is configured', async () => {
      requireEnv('SF_HOME_URL');
    });

    await When('the test authenticates to Salesforce', async () => {
      const homeUrl = requireEnv('SF_HOME_URL');
      await ensureAuthenticated(page, homeUrl);
      await closeAppLauncherIfOpen(page);
    });

    await And('BOULOGNE magasin has Restrictif - Création client unchecked', async () => {
      await openMagasinsTab(page);
      await switchToAllListView(page);
      const checkboxScreenshot = await verifyMagasinRestrictifCreationClientState(page, nonRestrictiveStore, false);
      await attachPng('magasin-restrictif-creation-client-unchecked.png', checkboxScreenshot);
    });

    await And('the created account is opened by SIRET', async () => {
      await searchAndOpenAccount(page, companyName, siret);
    });

    await Then('Salesforce account and associated contact match submitted values', async () => {
      await assertAccountDetails(page, companyName, siret, city, rows);
      await assertAssociatedContactDetails(page, contactEmail, companyName, rows);
    });

    await And('non-restrictive Salesforce fields match the submitted contact', async () => {
      await assertNonRestrictiveAccountDetails(page, rows, contactFirstName, contactLastName, 9);
    });

    const summary = await attachVerificationSummary(rows);
    assertNoVerificationMismatches(rows, summary);
  });
});

