import { test } from '../../src/fixtures/test-fixtures';
import { AuthPage } from '../../src/pages/auth.page';
import { HomePage } from '../../src/pages/home.page';
import { RegistrationAccountPage } from '../../src/pages/registration-account.page';
import { RegistrationCompanyPage } from '../../src/pages/registration-company.page';
import { RegistrationContactPage } from '../../src/pages/registration-contact.page';
import { RegistrationReviewPage } from '../../src/pages/registration-review.page';
import { verifyAccountAddressTypeRules } from '../../src/utils/sf-account-address-update.util';
import {
  closeAppLauncherIfOpen,
  ensureAuthenticated,
  searchAndOpenAccount,
  type VerificationRow,
} from '../../src/utils/sf-registration-verification.util';
import { writeRegistrationOutput } from '../../src/utils/registration-output.util';
import { createBddSteps } from './support/bdd-steps.util';
import {
  assertNoVerificationMismatches,
  attachPng,
  attachSetupDiagnosticsArtifacts,
  attachVerificationSummary,
  requireEnv,
} from './support/spec-reporting.util';

test.describe('Guest Non-Restrictive Registration Address Update', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  test('E2E non-restrictive registration followed by Salesforce address type checks', async ({
    page,
    guestRegistrationData,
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

    await Then('address type rules are validated in Salesforce', async () => {
      const artifacts = await verifyAccountAddressTypeRules(page, rows);
      if (artifacts.addressesSectionInitialScreenshot) {
        await attachPng('addresses-section-initial.png', artifacts.addressesSectionInitialScreenshot);
      }
      if (artifacts.shippingDeleteBlockedScreenshot) {
        await attachPng('shipping-delete-blocked-popup.png', artifacts.shippingDeleteBlockedScreenshot);
      }
      if (artifacts.shippingAddressUpdatedScreenshot) {
        await attachPng('shipping-address-updated.png', artifacts.shippingAddressUpdatedScreenshot);
      }
      if (artifacts.billingAddressDeletedScreenshot) {
        await attachPng('billing-address-deleted.png', artifacts.billingAddressDeletedScreenshot);
      }
    });

    const summary = await attachVerificationSummary(rows);
    assertNoVerificationMismatches(rows, summary);
  });
});
