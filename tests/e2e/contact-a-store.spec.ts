import { expect, test } from '../../src/fixtures/test-fixtures';
import { loginToSalesforceViaSoapFrontdoor } from '../../src/utils/salesforce-soap-auth.util';
import {
  buildVerificationSummary,
  closeAppLauncherIfOpen,
  gotoWithAbortRecovery,
  type VerificationRow,
} from '../../src/utils/sf-registration-verification.util';
import {
  dismissCookies,
  fillContactSupportForm,
  openSignInFromHome,
  waitForPageByUrl,
} from '../../src/utils/contact-form.util';
import { escapeRegex } from '../../src/utils/random.util';
import {
  openMagasinsTab,
  openStoreResponsibleUser,
  resolveActiveSalesforcePage,
  switchToAllListView,
  verifyFieldValue,
  waitForContactRequestDetailsReady,
  waitForLightningShellReady,
  waitForMessageClientHeaderReady,
  openContactRequestFromNotifications,
  clickAndMaybeCapturePopup,
} from '../../src/utils/sf-contact-request-verification.util';
import { clickLoginAsCurrentUserRecord, waitForLoginAsSession } from '../../src/utils/sf-login-as.util';
import { createBddSteps } from './support/bdd-steps.util';

test.describe('Contact A Store To Salesforce Verification', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  test('Contact a store', async ({ page, contactStoreRequestData }) => {
    const { Given, When, Then, And } = createBddSteps((title, body) => test.step(title, body));

    const store = contactStoreRequestData.store;
    const input = contactStoreRequestData.input;
    let publicPage = page;
    let sfPage = page;
    let responsibleName = '';
    const rows: VerificationRow[] = [];

    await Given('a customer opens the contact-a-store flow from the public website', async () => {
      await page.goto('/promocash/', { waitUntil: 'domcontentloaded' });
      await dismissCookies(page);
      publicPage = await openSignInFromHome(page);
      await dismissCookies(publicPage);

      const contactStoreLink = publicPage.getByRole('link', { name: /Contacter votre magasin/i }).first();
      await contactStoreLink.scrollIntoViewIfNeeded();
      await contactStoreLink.click();
      publicPage = await waitForPageByUrl(page.context(), /\/promocash\/contactsupport/i, 30000);
      await dismissCookies(publicPage);
    });

    await When('the customer submits a contact request for a store', async () => {
      await fillContactSupportForm(publicPage, input);
      await publicPage.getByRole('button', { name: /Envoyer ma demande/i }).click();
      await expect(
        publicPage.getByText(new RegExp(`Votre message a .* envoy.*${escapeRegex(store)}.*recontact`, 'i')).first()
      ).toBeVisible({ timeout: 30000 });
    });

    await Given('Salesforce home URL is configured', async () => {
      const sfHomeUrl = process.env.SF_HOME_URL;
      if (!sfHomeUrl) {
        throw new Error('Missing SF_HOME_URL in environment.');
      }
    });

    await When('the test logs into Salesforce and opens the store responsible user', async () => {
      const sfHomeUrl = process.env.SF_HOME_URL as string;
      await loginToSalesforceViaSoapFrontdoor(page);
      sfPage = await resolveActiveSalesforcePage(page.context(), sfHomeUrl);
      await gotoWithAbortRecovery(sfPage, sfHomeUrl);
      await waitForLightningShellReady(sfPage);
      await closeAppLauncherIfOpen(sfPage);

      await openMagasinsTab(sfPage);
      await switchToAllListView(sfPage);
      responsibleName = await openStoreResponsibleUser(sfPage, store);
    });

    await And('the test switches into login-as session and opens matching notification', async () => {
      sfPage = await clickAndMaybeCapturePopup(sfPage, async () => {
        await sfPage.getByRole('button', { name: /User Detail/i }).first().click();
      });

      sfPage = await clickLoginAsCurrentUserRecord(sfPage);
      sfPage = await waitForLoginAsSession(sfPage, 60000);
      await waitForLightningShellReady(sfPage);

      const notificationTextPattern = new RegExp(
        `${escapeRegex(input.lastName)}\\s+${escapeRegex(input.firstName)}\\s+vous\\s+a\\s+contact`,
        'i'
      );
      await openContactRequestFromNotifications(sfPage, notificationTextPattern);
    });

    await Then('Salesforce message client fields match the submitted contact request', async () => {
      await expect(sfPage.getByText(/Message client/i).first()).toBeVisible({ timeout: 30000 });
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

    await And('the login-as session is exited cleanly', async () => {
      await sfPage.getByRole('link', { name: /Se d.*connecter en tant que/i }).first().click();
      await expect(
        sfPage.getByText(new RegExp(`Connect.*en tant que\\s+${escapeRegex(responsibleName)}`, 'i')).first()
      ).toHaveCount(0);
    });
  });
});

