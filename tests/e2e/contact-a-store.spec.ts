import { expect, test } from '@playwright/test';
import { loginToSalesforceViaSoapFrontdoor } from '../../src/utils/salesforce-soap-auth.util';
import { buildVerificationSummary, closeAppLauncherIfOpen, gotoWithAbortRecovery, type VerificationRow } from '../../src/utils/sf-registration-verification.util';
import {
  buildContactRequestInput,
  dismissCookies,
  escapeRegex,
  fillContactSupportForm,
  openSignInFromHome,
  pickRandomStore,
  waitForPageByUrl,
} from '../../src/utils/contact-form.util';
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

test('Contact a store', async ({ page }) => {
  test.setTimeout(2 * 60 * 1000);

  const store = pickRandomStore(['BOULOGNE', 'ROMANS', 'LORIENT', 'SENS']);
  const input = buildContactRequestInput(store);

  await page.goto('/promocash/', { waitUntil: 'domcontentloaded' });
  await dismissCookies(page);
  let publicPage = await openSignInFromHome(page);
  await dismissCookies(publicPage);

  const contactStoreLink = publicPage.getByRole('link', { name: /Contacter votre magasin/i }).first();
  await contactStoreLink.scrollIntoViewIfNeeded();
  await contactStoreLink.click();
  publicPage = await waitForPageByUrl(page.context(), /\/promocash\/contactsupport/i, 30000);
  await dismissCookies(publicPage);

  await fillContactSupportForm(publicPage, input);
  await publicPage.getByRole('button', { name: /Envoyer ma demande/i }).click();
  await expect(
    publicPage.getByText(new RegExp(`Votre message a .* envoy.*${escapeRegex(store)}.*recontact`, 'i')).first()
  ).toBeVisible({ timeout: 30000 });

  const sfHomeUrl = process.env.SF_HOME_URL;
  if (!sfHomeUrl) {
    throw new Error('Missing SF_HOME_URL in environment.');
  }

  await loginToSalesforceViaSoapFrontdoor(page);
  let sfPage = await resolveActiveSalesforcePage(page.context(), sfHomeUrl);
  await gotoWithAbortRecovery(sfPage, sfHomeUrl);
  await waitForLightningShellReady(sfPage);
  await closeAppLauncherIfOpen(sfPage);

  await openMagasinsTab(sfPage);
  await switchToAllListView(sfPage);
  const responsibleName = await openStoreResponsibleUser(sfPage, store);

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

  const rows: VerificationRow[] = [];
  await expect(sfPage.getByText(/Message client/i).first()).toBeVisible({ timeout: 30000 });
  await waitForMessageClientHeaderReady(sfPage);
  await waitForContactRequestDetailsReady(sfPage);
  await verifyFieldValue(sfPage, 'Enseigne', input.store, rows);
  await verifyFieldValue(sfPage, 'Prénom', input.lastName, rows);
  await verifyFieldValue(sfPage, 'Nom', input.firstName, rows);
  await verifyFieldValue(sfPage, 'Adresse Mail', input.email, rows);
  await verifyFieldValue(sfPage, 'Téléphone', input.phone, rows);
  await verifyFieldValue(sfPage, 'Objet', input.subject, rows);
  await verifyFieldValue(sfPage, 'Description de la demande', input.message, rows);

  const summary = buildVerificationSummary(rows);
  await test.info().attach('sf-entered-vs-verified.md', {
    body: summary,
    contentType: 'text/markdown',
  });

  const mismatches = rows.filter((row) => row.status === 'MISMATCH');
  expect(mismatches, `Found ${mismatches.length} mismatch(es) between entered and verified values.\n${summary}`).toEqual([]);

  await sfPage.getByRole('link', { name: /Se d.*connecter en tant que/i }).first().click();
  await expect(sfPage.getByText(new RegExp(`Connect.*en tant que\\s+${escapeRegex(responsibleName)}`, 'i')).first()).toHaveCount(0);
});
