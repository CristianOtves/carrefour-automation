import { test } from '../../src/fixtures/test-fixtures';
import { createBddSteps } from './support/bdd-steps.util';
import { createRegistrationScenario } from './support/business-workflows.util';

test.describe('Guest Non-Restrictive Registration To Salesforce', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  test('E2E non-restrictive registration to Salesforce verification', async ({
    page,
    homePage,
    authPage,
    registrationAccountPage,
    registrationCompanyPage,
    registrationContactPage,
    registrationReviewPage,
    guestRegistrationData,
  }) => {
    const { Given, When, Then, And } = createBddSteps((title, body) => test.step(title, body));
    const scenario = createRegistrationScenario({
      page,
      homePage,
      authPage,
      registrationAccountPage,
      registrationCompanyPage,
      registrationContactPage,
      registrationReviewPage,
      guestRegistrationData,
    });
    const nonRestrictiveStore = 'BOULOGNE';

    await Given('a guest user starts non-restrictive registration', async () => {
      await scenario.startGuestRegistration();
    });

    await When('the user submits registration details', async () => {
      await scenario.submitGuestRegistration();
    });

    await And('registration data is persisted for traceability', async () => {
      scenario.persistRegistrationTrace();
    });

    await When('the test authenticates to Salesforce', async () => {
      await scenario.authenticateToSalesforce();
    });

    await And('BOULOGNE magasin has Restrictif - Creation client unchecked', async () => {
      await scenario.verifyNonRestrictiveStoreIsUnchecked(nonRestrictiveStore);
    });

    await And('the created account is opened by SIRET', async () => {
      await scenario.openCreatedAccount();
    });

    await Then('Salesforce account and associated contact match submitted values', async () => {
      await scenario.verifyRegistrationInSalesforce();
    });

    await And('non-restrictive Salesforce fields match the submitted contact', async () => {
      await scenario.verifyNonRestrictiveSalesforceFields();
    });

    await And('the verification report contains no mismatches', async () => {
      await scenario.completeVerification();
    });
  });
});
