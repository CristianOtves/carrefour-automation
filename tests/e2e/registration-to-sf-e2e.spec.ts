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
  buildVerificationSummary,
  closeAppLauncherIfOpen,
  ensureAuthenticated,
  searchAndOpenAccount,
  type VerificationRow,
} from '../../src/utils/sf-registration-verification.util';
import { writeRegistrationOutput } from '../../src/utils/registration-output.util';

test('E2E registration to Salesforce verification', async ({ page, guestRegistrationData }) => {
  test.setTimeout(6 * 60 * 1000);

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

  await test.step('Submit guest registration flow', async () => {
    await homePage.goto();
    await homePage.dismissCookies();
    await homePage.openSignIn();
    await authPage.dismissCookies();
    await authPage.openCreateAccount();
    await authPage.dismissCookies();

    await registrationAccountPage.selectLegalForm();
    await registrationAccountPage.fillAccountDetails(guestRegistrationData.account);
    await registrationAccountPage.clickNext();

    await registrationCompanyPage.completeCompanyStep(guestRegistrationData.company);
    await registrationCompanyPage.clickNext();

    await registrationContactPage.completeContactStep(guestRegistrationData.contact);

    await registrationReviewPage.setNoMarketingConsent();
    await registrationReviewPage.acceptTermsAndSubmit();
    await registrationReviewPage.verifySuccessAndReturnHome();
  });

  await test.step('Persist artifact for traceability', async () => {
    writeRegistrationOutput({
      createdAt: new Date().toISOString(),
      companyName,
      contactEmail,
      siret,
      city,
    });
  });

  await test.step('Authenticate to Salesforce', async () => {
    const homeUrl = process.env.SF_HOME_URL;
    if (!homeUrl) {
      throw new Error('Missing SF_HOME_URL in environment.');
    }

    await ensureAuthenticated(page, homeUrl);
    await closeAppLauncherIfOpen(page);
  });

  await test.step('Search account by SIRET and open record', async () => {
    await searchAndOpenAccount(page, companyName, siret);
  });

  const rows: VerificationRow[] = [];
  await test.step('Verify account and associated contact details in Salesforce', async () => {
    await assertAccountDetails(page, companyName, siret, city, rows);
    await assertAssociatedContactDetails(page, contactEmail, companyName, rows);
  });

  const summary = buildVerificationSummary(rows);
  await test.info().attach('sf-entered-vs-verified.md', {
    body: summary,
    contentType: 'text/markdown',
  });

  const mismatches = rows.filter((row) => row.status === 'MISMATCH');
  expect(
    mismatches,
    `Found ${mismatches.length} mismatch(es) between entered and verified values.\n${summary}`
  ).toEqual([]);
});
