import { test } from '../../src/fixtures/test-fixtures';
import { loginToSalesforceViaSoapFrontdoor } from '../../src/utils/salesforce-soap-auth.util';
import {
  closeAppLauncherIfOpen,
  gotoWithAbortRecovery,
  type VerificationRow,
} from '../../src/utils/sf-registration-verification.util';
import {
  openContactSupportFromHome,
  submitContactSupportAndAssertSuccess,
} from '../../src/utils/contact-form.util';
import {
  contactRequestNotificationPattern,
  openMagasinsTab,
  openCurrentUserDetail,
  openContactRequestFromNotifications,
  openStoreResponsibleUser,
  resolveActiveSalesforcePageFromRoot,
  switchToAllListView,
  verifyFieldValue,
  waitForContactRequestDetailsReady,
  waitForLightningShellReady,
  waitForMessageClientHeaderReady,
  waitForMessageClientRecord,
} from '../../src/utils/sf-contact-request-verification.util';
import { clickLoginAsCurrentUserRecord, logoutLoginAsSession, waitForLoginAsSession } from '../../src/utils/sf-login-as.util';
import { createBddSteps } from './support/bdd-steps.util';
import { assertNoVerificationMismatches, attachVerificationSummary, requireEnv } from './support/spec-reporting.util';

test.describe('Contact A Store To Salesforce Verification', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  test('Contact a store', async ({ page, contactStoreRequestData }) => {
    const { Given, When, Then, And } = createBddSteps((title, body) => test.step(title, body));

    const store = contactStoreRequestData.store;
    const input = contactStoreRequestData.input;
    let publicPage = page;
    let sfPage = page;
    const rows: VerificationRow[] = [];

    await Given('a customer opens the contact-a-store flow from the public website', async () => {
      publicPage = await openContactSupportFromHome(page);
    });

    await When('the customer submits a contact request for a store', async () => {
      await submitContactSupportAndAssertSuccess(publicPage, input, store);
    });

    await Given('Salesforce home URL is configured', async () => {
      requireEnv('SF_HOME_URL');
    });

    await When('the test logs into Salesforce and opens the store responsible user', async () => {
      const sfHomeUrl = requireEnv('SF_HOME_URL');
      await loginToSalesforceViaSoapFrontdoor(page);
      sfPage = await resolveActiveSalesforcePageFromRoot(page, sfHomeUrl);
      await gotoWithAbortRecovery(sfPage, sfHomeUrl);
      await waitForLightningShellReady(sfPage);
      await closeAppLauncherIfOpen(sfPage);

      await openMagasinsTab(sfPage);
      await switchToAllListView(sfPage);
      await openStoreResponsibleUser(sfPage, store);
    });

    await And('the test switches into login-as session and opens matching notification', async () => {
      sfPage = await openCurrentUserDetail(sfPage);

      sfPage = await clickLoginAsCurrentUserRecord(sfPage);
      sfPage = await waitForLoginAsSession(sfPage, 60000);
      await waitForLightningShellReady(sfPage);

      const notificationTextPattern = contactRequestNotificationPattern(input.firstName, input.lastName);
      await openContactRequestFromNotifications(sfPage, notificationTextPattern);
    });

    await Then('Salesforce message client fields match the submitted contact request', async () => {
      await waitForMessageClientRecord(sfPage);
      await waitForMessageClientHeaderReady(sfPage);
      await waitForContactRequestDetailsReady(sfPage);
      await verifyFieldValue(sfPage, 'Enseigne', input.store, rows);
      await verifyFieldValue(sfPage, 'Pr\u00E9nom', input.lastName, rows);
      await verifyFieldValue(sfPage, 'Nom', input.firstName, rows);
      await verifyFieldValue(sfPage, 'Adresse Mail', input.email, rows);
      await verifyFieldValue(sfPage, 'T\u00E9l\u00E9phone', input.phone, rows);
      await verifyFieldValue(sfPage, 'Objet', input.subject, rows);
      await verifyFieldValue(sfPage, 'Description de la demande', input.message, rows);
    });

    const summary = await attachVerificationSummary(rows);
    assertNoVerificationMismatches(rows, summary);

    await And('the login-as session is exited cleanly', async () => {
      await logoutLoginAsSession(sfPage);
    });
  });
});

