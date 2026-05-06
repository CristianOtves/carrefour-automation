import { test } from '../../src/fixtures/test-fixtures';
import { createBddSteps } from './support/bdd-steps.util';
import { createRegistrationScenario } from './support/business-workflows.util';

test.describe('Guest Restrictive Registration To Salesforce Accept', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  test('E2E restrictive registration to Salesforce accept verification', async ({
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
    const restrictiveStore = 'AGEN';
    let accountRecordUrl = '';
    let loginAsPage = page;

    await Given('a guest user starts restrictive account registration', async () => {
      await scenario.startGuestRegistration();
    });

    await When('the user submits account and company details with AGEN store', async () => {
      await scenario.submitGuestRegistration({ preferredStore: restrictiveStore });
    });

    await And('registration data is persisted for traceability', async () => {
      scenario.persistRegistrationTrace();
    });

    await When('the test authenticates to Salesforce', async () => {
      await scenario.authenticateToSalesforce();
    });

    await And('the created account is opened by SIRET', async () => {
      accountRecordUrl = await scenario.openCreatedAccountAndRememberUrl();
    });

    await Then('Salesforce account and associated contact match submitted values', async () => {
      await scenario.verifyRegistrationInSalesforce(restrictiveStore);
    });

    await And('restrictive Salesforce fields match expected values', async () => {
      await scenario.verifyRestrictiveSalesforceFields();
    });

    await And('the store delivery-contact user logs in and activates buyer mode', async () => {
      loginAsPage = await scenario.activateBuyerAsStoreDeliveryUser(restrictiveStore, accountRecordUrl);
    });

    await And('the account is auto-returned and shows activated status and customer number', async () => {
      await scenario.verifyPostBuyerActivationAccountDetails(loginAsPage);
    });

    await And('the login-as session is closed cleanly', async () => {
      await scenario.closeLoginAsSession(loginAsPage);
    });

    await And('the verification report contains no mismatches', async () => {
      await scenario.completeVerification();
    });
  });
});
