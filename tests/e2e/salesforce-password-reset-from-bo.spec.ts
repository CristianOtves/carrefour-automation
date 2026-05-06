import { test } from '../../src/fixtures/test-fixtures';
import { createBddSteps } from './support/bdd-steps.util';
import { createPasswordResetScenario } from './support/business-workflows.util';

test.describe('Salesforce BO Password Reset - Contact User', () => {
  test.describe.configure({ timeout: 12 * 60 * 1000 });

  test('reset password from BO contact flow and validate front + connected mode', async ({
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
    const scenario = createPasswordResetScenario({
      page,
      homePage,
      authPage,
      registrationAccountPage,
      registrationCompanyPage,
      registrationContactPage,
      registrationReviewPage,
      guestRegistrationData,
    });
    let resetLink = '';

    await Given('a guest user starts non-restrictive registration', async () => {
      await scenario.startGuestRegistration();
    });

    await When('the user submits registration details with a unique contact email', async () => {
      await scenario.submitGuestRegistration();
    });

    await And('registration data is persisted for traceability', async () => {
      scenario.persistRegistrationTrace();
    });

    await Given('the test authenticates to Salesforce BO', async () => {
      await scenario.authenticateToSalesforce();
    });

    await When('the created account is opened by SIRET and its associated contact is selected', async () => {
      await scenario.openCreatedContactInSalesforce();
    });

    await And('the BO user triggers reset password confirmation', async () => {
      await scenario.triggerBoPasswordReset();
    });

    await And('the reset link is retrieved from the configured mailbox', async () => {
      resetLink = await scenario.retrieveResetLink();
    });

    await Then('the reset link opens password reset page and new password is applied', async () => {
      await scenario.applyResetPasswordAndVerifyFront(resetLink);
    });

    await And('front login works with the new password after logout', async () => {
      await scenario.verifyFrontLoginWithResetPassword();
    });
  });
});
