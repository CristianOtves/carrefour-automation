import { test } from '../../src/fixtures/test-fixtures';
import { createContactStoreScenario } from './support/business-workflows.util';
import { createBddSteps } from './support/bdd-steps.util';

test.describe('Contact A Store To Salesforce Verification', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  test('Contact a store', async ({ page, contactStoreRequestData }) => {
    const { Given, When, Then, And } = createBddSteps((title, body) => test.step(title, body));
    const scenario = createContactStoreScenario({ page, contactStoreRequestData });

    await Given('a customer opens the contact-a-store flow from the public website', async () => {
      await scenario.openPublicContactFlow();
    });

    await When('the customer submits a contact request for a store', async () => {
      await scenario.submitContactRequest();
    });

    await When('the test logs into Salesforce and opens the store responsible user', async () => {
      await scenario.openStoreResponsibleUserInSalesforce();
    });

    await And('the test switches into login-as session and opens matching notification', async () => {
      await scenario.openMatchingNotification();
    });

    await Then('Salesforce message client fields match the submitted contact request', async () => {
      await scenario.verifyContactRequestInSalesforce();
    });

    await And('the verification report contains no mismatches', async () => {
      await scenario.completeVerification();
    });

    await And('the login-as session is exited cleanly', async () => {
      await scenario.closeLoginAsSession();
    });
  });
});

