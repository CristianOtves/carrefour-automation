import { expect, test } from '../../src/fixtures/test-fixtures';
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
  buildVerificationSummary,
  closeAppLauncherIfOpen,
  ensureAuthenticated,
  searchAndOpenAccount,
  type VerificationRow,
} from '../../src/utils/sf-registration-verification.util';
import { writeRegistrationOutput } from '../../src/utils/registration-output.util';
import { createBddSteps } from './support/bdd-steps.util';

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
      const homeUrl = process.env.SF_HOME_URL;
      if (!homeUrl) {
        throw new Error('Missing SF_HOME_URL in environment.');
      }
    });

    await When('the test authenticates to Salesforce', async () => {
      const homeUrl = process.env.SF_HOME_URL as string;
      await ensureAuthenticated(page, homeUrl);
      await closeAppLauncherIfOpen(page);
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

    const summary = buildVerificationSummary(rows);
    await test.info().attach('sf-entered-vs-verified.md', {
      body: summary,
      contentType: 'text/markdown',
    });

    const mismatches = rows.filter((row) => row.status === 'MISMATCH');
    // Handles expect for the current workflow.
    expect(
      mismatches,
      `Found ${mismatches.length} mismatch(es) between entered and verified values.\n${summary}`
    ).toEqual([]);
  });
});

