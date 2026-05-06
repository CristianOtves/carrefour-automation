import { type Page } from '@playwright/test';
import type { RegistrationAccountData } from '../../../src/pages/registration-account.page';
import type { RegistrationCompanyData } from '../../../src/pages/registration-company.page';
import type { RegistrationContactData } from '../../../src/pages/registration-contact.page';
import {
  openFirstAssociatedContact,
  updateAccountFieldsAndVerify,
  updateContactFieldsAndVerify,
  type AccountContactUpdateInput,
} from '../../../src/utils/sf-account-contact-update.util';
import { verifyAccountAddressTypeRules } from '../../../src/utils/sf-account-address-update.util';
import { writeRegistrationOutput } from '../../../src/utils/registration-output.util';
import {
  assertAccountDetails,
  assertAssociatedContactDetails,
  assertNonRestrictiveAccountDetails,
  assertPostBuyerActivationAccountDetails,
  assertPostRejectAccountDetails,
  assertRestrictiveAccountDetails,
  closeAppLauncherIfOpen,
  ensureAuthenticated,
  searchAndOpenAccount,
  searchAndOpenContactByEmail,
  type VerificationRow,
} from '../../../src/utils/sf-registration-verification.util';
import {
  contactRequestNotificationPattern,
  openCurrentUserDetail,
  openMagasinsTab,
  openContactRequestFromNotifications,
  openStoreResponsibleUser,
  resolveActiveSalesforcePageFromRoot,
  switchToAllListView,
  verifyFieldValue,
  verifyMagasinRestrictifCreationClientState,
  waitForContactRequestDetailsReady,
  waitForLightningShellReady,
  waitForMessageClientHeaderReady,
  waitForMessageClientRecord,
} from '../../../src/utils/sf-contact-request-verification.util';
import {
  clickLoginAsCurrentUserRecord,
  logoutLoginAsSession,
  waitForLoginAsSession,
} from '../../../src/utils/sf-login-as.util';
import {
  openContactSupportFromHome,
  submitContactSupportAndAssertSuccess,
} from '../../../src/utils/contact-form.util';
import {
  activateBuyerAsStoreDeliveryUser,
  rejectAccountAsStoreDeliveryUser,
  verifyStoreDeliveryContactUserVisible,
} from '../../../src/utils/sf-restrictive-registration.util';
import {
  applyNewPasswordFromResetPage,
  assertCurrentContactEmail,
  logoutFromFront,
  openFrontLoginStart,
  readDisplayedEmail,
  resolveResetLink,
  signInFromFront,
  triggerResetPasswordFromBo,
  verifyFrontLoggedInAfterReset,
  verifyFrontUserIdentity,
} from '../../../src/utils/sf-password-reset.util';
import { escapeRegex } from '../../../src/utils/random.util';
import {
  assertNoVerificationMismatches,
  attachPng,
  attachSalesforceSearchDiagnostics,
  attachSetupDiagnosticsArtifacts,
  attachVerificationSummary,
  currentUrl,
  requireEnv,
} from './spec-reporting.util';

type RegistrationPages = {
  homePage: {
    goto(): Promise<void>;
    dismissCookies(): Promise<void>;
    openSignIn(): Promise<void>;
  };
  authPage: {
    dismissCookies(): Promise<void>;
    openCreateAccount(): Promise<void>;
  };
  registrationAccountPage: {
    selectLegalForm(): Promise<void>;
    fillAccountDetails(input: RegistrationAccountData): Promise<void>;
    clickNext(): Promise<void>;
  };
  registrationCompanyPage: {
    fillCompanyStep(input: RegistrationCompanyData): Promise<void>;
    clickNext(): Promise<void>;
  };
  registrationContactPage: {
    fillContactStep(input: RegistrationContactData): Promise<void>;
  };
  registrationReviewPage: {
    setNoMarketingConsent(): Promise<void>;
    submitRegistrationWithAcceptedTerms(): Promise<void>;
    assertSuccessAndReturnHome(): Promise<void>;
  };
};

type GuestRegistrationData = {
  account: {
    siret: string;
    city: string;
    preferredStore?: string;
  };
  company: {
    company: {
      denominationCommerciale: string;
    };
  };
  contact: {
    firstName: string;
    lastName: string;
    email: string;
  };
};

type RegistrationTrace = {
  companyName: string;
  contactEmail: string;
  siret: string;
  city: string;
};

type ContactRequestInput = {
  firstName: string;
  lastName: string;
  store: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
};

type PasswordResetConfig = {
  sfHomeUrl: string;
  frontBaseUrl: string;
  newPassword: string;
  subjectKeyword: string;
  mailboxWaitMs: number;
  expectedFrontUserName: string;
};

type RegistrationScenarioFixtures = RegistrationPages & {
  page: Page;
  guestRegistrationData: GuestRegistrationData;
  accountContactUpdateData?: AccountContactUpdateInput;
};

type ContactStoreScenarioFixtures = {
  page: Page;
  contactStoreRequestData: {
    store: string;
    input: ContactRequestInput;
  };
};

type PasswordResetScenarioFixtures = RegistrationPages & {
  page: Page;
  guestRegistrationData: GuestRegistrationData;
};

// Creates a high-level registration scenario facade so specs stay readable as business steps.
export function createRegistrationScenario(fixtures: RegistrationScenarioFixtures) {
  const trace = registrationTrace(fixtures.guestRegistrationData);
  const rows: VerificationRow[] = [];
  const registrationPages = registrationPagesFrom(fixtures);
  let accountRecordUrl = '';
  let loginAsPage: Page | null = null;

  return {
    startGuestRegistration: () => openGuestRegistration(registrationPages),
    submitGuestRegistration: (options: { preferredStore?: string } = {}) =>
      submitGuestRegistration(registrationPages, fixtures.guestRegistrationData, options),
    persistRegistrationTrace: () => persistRegistrationTrace(trace),
    authenticateToSalesforce: () => authenticateToSalesforce(fixtures.page),
    openCreatedAccount: () => openCreatedAccount(fixtures.page, trace),
    openCreatedAccountAndRememberUrl: async () => {
      accountRecordUrl = await openCreatedAccountAndRememberUrl(fixtures.page, trace);
      return accountRecordUrl;
    },
    verifyRegistrationInSalesforce: (cityOrStore?: string) =>
      verifyRegistrationInSalesforce(fixtures.page, trace, rows, cityOrStore),
    verifyNonRestrictiveSalesforceFields: () =>
      assertNonRestrictiveAccountDetails(
        fixtures.page,
        rows,
        fixtures.guestRegistrationData.contact.firstName,
        fixtures.guestRegistrationData.contact.lastName,
        9
      ),
    verifyNonRestrictiveStoreIsUnchecked: async (storeName: string) => {
      await openMagasinsTab(fixtures.page);
      await switchToAllListView(fixtures.page);
      const screenshot = await verifyMagasinRestrictifCreationClientState(fixtures.page, storeName, false);
      await attachPng('magasin-restrictif-creation-client-unchecked.png', screenshot);
    },
    updateAccountFieldsInSalesforce: async () => {
      const updateData = requireAccountContactUpdateData(fixtures);
      await updateAccountFieldsAndVerify(fixtures.page, updateData.account, rows);
    },
    updateAssociatedContactInSalesforce: async () => {
      const updateData = requireAccountContactUpdateData(fixtures);
      await updateAssociatedContactInSalesforce(fixtures.page, updateData.contact, rows);
    },
    verifyAddressTypeRulesInSalesforce: async () => {
      const artifacts = await verifyAccountAddressTypeRules(fixtures.page, rows);
      await attachAddressRuleEvidence(artifacts);
    },
    verifyRestrictiveSalesforceFields: () => assertRestrictiveAccountDetails(fixtures.page, rows),
    verifyRestrictiveStoreDeliveryContactVisible: async (storeName: string) => {
      const result = await verifyStoreDeliveryContactUserVisible(fixtures.page, storeName);
      await attachPng('magasin-restrictif-creation-client-checked.png', result.restrictifCreationClientScreenshot);
      await attachPng('magasin-delivery-contact-user-visible.png', result.contactsScreenshot);
      rows.push({
        field: 'Store delivery-contact user',
        entered: `Visible for ${storeName}`,
        observed: result.employeeName,
        status: 'MATCH',
      });
    },
    activateBuyerAsStoreDeliveryUser: async (
      storeName: string,
      rememberedAccountRecordUrl = requireRememberedAccountRecordUrl(accountRecordUrl)
    ) => {
      const activationResult = await activateBuyerAsStoreDeliveryUser(fixtures.page, {
        storeName,
        accountRecordUrl: rememberedAccountRecordUrl,
      });
      loginAsPage = activationResult.sfPage;
      await attachBuyerActivationEvidence(activationResult);
      return loginAsPage;
    },
    rejectAccountAsStoreDeliveryUser: async (
      storeName: string,
      rememberedAccountRecordUrl = requireRememberedAccountRecordUrl(accountRecordUrl)
    ) => {
      const rejectionResult = await rejectAccountAsStoreDeliveryUser(fixtures.page, {
        storeName,
        accountRecordUrl: rememberedAccountRecordUrl,
      });
      loginAsPage = rejectionResult.sfPage;
      await attachRejectionEvidence(rejectionResult);
      return loginAsPage;
    },
    verifyPostBuyerActivationAccountDetails: (sfPage = requireLoginAsPage(loginAsPage, 'buyer activation')) =>
      assertPostBuyerActivationAccountDetails(sfPage, rows),
    verifyPostRejectAccountDetails: (sfPage = requireLoginAsPage(loginAsPage, 'account rejection')) =>
      assertPostRejectAccountDetails(sfPage, rows),
    closeLoginAsSession: (sfPage = loginAsPage ?? fixtures.page) => logoutLoginAsSession(sfPage),
    completeVerification: () => completeVerification(rows),
  };
}

// Creates a high-level contact-store scenario facade for the end-to-end Salesforce verification.
export function createContactStoreScenario(fixtures: ContactStoreScenarioFixtures) {
  const { page, contactStoreRequestData } = fixtures;
  const rows: VerificationRow[] = [];
  let publicPage = page;
  let sfPage = page;

  return {
    openPublicContactFlow: async () => {
      publicPage = await openContactSupportFromHome(page);
    },
    submitContactRequest: () =>
      submitContactSupportAndAssertSuccess(publicPage, contactStoreRequestData.input, contactStoreRequestData.store),
    openStoreResponsibleUserInSalesforce: async () => {
      sfPage = await openStoreResponsibleUserInSalesforce(page, contactStoreRequestData.store);
    },
    openMatchingNotification: async () => {
      sfPage = await openMatchingContactRequestNotification(sfPage, contactStoreRequestData.input);
    },
    verifyContactRequestInSalesforce: () =>
      verifyContactRequestInSalesforce(sfPage, contactStoreRequestData.input, rows),
    closeLoginAsSession: () => logoutLoginAsSession(sfPage),
    completeVerification: () => completeVerification(rows),
  };
}

// Creates a password-reset scenario facade that owns trace/config/page state outside the spec body.
export function createPasswordResetScenario(fixtures: PasswordResetScenarioFixtures) {
  const trace = registrationTrace(fixtures.guestRegistrationData);
  const config = passwordResetConfig(fixtures.guestRegistrationData);
  const registrationPages = registrationPagesFrom(fixtures);
  const createdContactEmail = fixtures.guestRegistrationData.contact.email;
  let activePage = fixtures.page;
  let contactEmail = createdContactEmail;
  let resetFlowStartedAt = new Date();
  let resetLink = '';

  return {
    startGuestRegistration: () => openGuestRegistration(registrationPages),
    submitGuestRegistration: () => submitGuestRegistration(registrationPages, fixtures.guestRegistrationData),
    persistRegistrationTrace: () => persistRegistrationTrace(trace),
    authenticateToSalesforce: () => authenticateToSalesforce(fixtures.page),
    openCreatedContactInSalesforce: async () => {
      await searchAndOpenContactByEmail(fixtures.page, createdContactEmail);
      await assertCurrentContactEmail(fixtures.page, createdContactEmail);
    },
    triggerBoPasswordReset: async () => {
      resetFlowStartedAt = markResetEmailWindow();
      const resetResult = await triggerBoResetPassword(activePage, createdContactEmail);
      activePage = resetResult.activePage;
      contactEmail = resetResult.contactEmail;
    },
    retrieveResetLink: async () => {
      resetLink = await retrieveResetLink(resetFlowStartedAt, config, contactEmail);
      return resetLink;
    },
    applyResetPasswordAndVerifyFront: (retrievedResetLink = requireResetLink(resetLink)) =>
      applyResetPasswordAndVerifyFront(activePage, retrievedResetLink, config),
    verifyFrontLoginWithResetPassword: () => verifyFrontLoginWithResetPassword(activePage, contactEmail, config),
  };
}

// Collects traceable registration values once so specs do not construct data inline.
export function registrationTrace(data: GuestRegistrationData): RegistrationTrace {
  return {
    companyName: data.company.company.denominationCommerciale,
    contactEmail: data.contact.email,
    siret: data.account.siret,
    city: data.account.city,
  };
}

// Fails early when the Salesforce home URL required by BO verification is missing.
export function assertSalesforceHomeConfigured(): void {
  requireEnv('SF_HOME_URL');
}

// Opens the public registration journey from the home page.
export async function openGuestRegistration(pages: RegistrationPages): Promise<void> {
  await pages.homePage.goto();
  await pages.homePage.dismissCookies();
  await pages.homePage.openSignIn();
  await pages.authPage.dismissCookies();
  await pages.authPage.openCreateAccount();
  await pages.authPage.dismissCookies();
}

// Completes account/company/contact/review registration steps.
export async function submitGuestRegistration(
  pages: RegistrationPages,
  data: GuestRegistrationData,
  options: { preferredStore?: string } = {}
): Promise<void> {
  await pages.registrationAccountPage.selectLegalForm();
  await pages.registrationAccountPage.fillAccountDetails({
    ...data.account,
    ...(options.preferredStore ? { preferredStore: options.preferredStore } : {}),
  });
  await pages.registrationAccountPage.clickNext();

  await pages.registrationCompanyPage.fillCompanyStep(data.company);
  await pages.registrationCompanyPage.clickNext();

  await pages.registrationContactPage.fillContactStep(data.contact);
  await pages.registrationReviewPage.setNoMarketingConsent();
  await pages.registrationReviewPage.submitRegistrationWithAcceptedTerms();
  await pages.registrationReviewPage.assertSuccessAndReturnHome();
}

// Persists created registration data for report/debug traceability.
export function persistRegistrationTrace(trace: RegistrationTrace): void {
  writeRegistrationOutput({
    createdAt: new Date().toISOString(),
    companyName: trace.companyName,
    contactEmail: trace.contactEmail,
    siret: trace.siret,
    city: trace.city,
  });
}

// Authenticates to Salesforce and attaches diagnostics if setup fails.
export async function authenticateToSalesforce(page: Page): Promise<void> {
  try {
    await ensureAuthenticated(page, requireEnv('SF_HOME_URL'));
    await closeAppLauncherIfOpen(page);
  } catch (error) {
    await attachSetupDiagnosticsArtifacts(page, 'sf-authentication', error);
    throw error;
  }
}

// Opens the created Salesforce account from global search by SIRET.
export async function openCreatedAccount(page: Page, trace: RegistrationTrace): Promise<void> {
  await searchAndOpenAccount(page, trace.companyName, trace.siret, { onDiagnostics: attachSalesforceSearchDiagnostics });
}

// Opens the first associated contact for the created account and checks the expected email.
export async function openCreatedContactFromAccount(page: Page, contactEmail: string): Promise<void> {
  await openFirstAssociatedContact(page);
  await assertCurrentContactEmail(page, contactEmail);
}

// Opens the created account and returns its record URL for later login-as flows.
export async function openCreatedAccountAndRememberUrl(page: Page, trace: RegistrationTrace): Promise<string> {
  await openCreatedAccount(page, trace);
  return currentUrl(page);
}

// Verifies common Account and Contact values submitted during registration.
export async function verifyRegistrationInSalesforce(
  page: Page,
  trace: RegistrationTrace,
  rows: VerificationRow[],
  cityOrStore: string = trace.city
): Promise<void> {
  await assertAccountDetails(page, trace.companyName, trace.siret, cityOrStore, rows);
  await assertAssociatedContactDetails(page, trace.contactEmail, trace.companyName, rows);
}

// Attaches the entered-vs-verified table and fails on mismatches.
export async function completeVerification(rows: VerificationRow[]): Promise<void> {
  const summary = await attachVerificationSummary(rows);
  assertNoVerificationMismatches(rows, summary);
}

// Attaches address-rule screenshots when the utility captured them.
export async function attachAddressRuleEvidence(artifacts: {
  addressesSectionInitialScreenshot?: Buffer;
  shippingDeleteBlockedScreenshot?: Buffer;
  shippingAddressUpdatedScreenshot?: Buffer;
  billingAddressDeletedScreenshot?: Buffer;
}): Promise<void> {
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
}

// Attaches buyer-activation screenshots for reviewer evidence.
export async function attachBuyerActivationEvidence(result: {
  sfPage: Page;
  restrictifCreationClientScreenshot: Buffer;
  beforeActivationScreenshot: Buffer;
}): Promise<void> {
  await attachPng('magasin-restrictif-creation-client-checked.png', result.restrictifCreationClientScreenshot);
  await attachPng('before-buyer-activation.png', result.beforeActivationScreenshot);
  await attachPng('after-buyer-activation.png', await result.sfPage.screenshot({ fullPage: true }));
}

// Attaches rejection-flow screenshots for reviewer evidence.
export async function attachRejectionEvidence(result: {
  restrictifCreationClientScreenshot: Buffer;
  beforeRejectScreenshot: Buffer;
  afterRejectScreenshot: Buffer;
  afterRejectSaveScreenshot: Buffer;
}): Promise<void> {
  await attachPng('magasin-restrictif-creation-client-checked.png', result.restrictifCreationClientScreenshot);
  await attachPng('before-demande-refusee-toggle.png', result.beforeRejectScreenshot);
  await attachPng('after-demande-refusee-toggle.png', result.afterRejectScreenshot);
  await attachPng('after-demande-refusee-save.png', result.afterRejectSaveScreenshot);
}

// Opens the current store responsible user in Salesforce.
export async function openStoreResponsibleUserInSalesforce(page: Page, store: string): Promise<Page> {
  const sfHomeUrl = requireEnv('SF_HOME_URL');
  await ensureAuthenticated(page, sfHomeUrl);
  const sfPage = await resolveActiveSalesforcePageFromRoot(page, sfHomeUrl);
  await ensureStandardLightningApp(sfPage, sfHomeUrl);
  await waitForLightningShellReady(sfPage);
  await closeAppLauncherIfOpen(sfPage);
  await openMagasinsTab(sfPage);
  await switchToAllListView(sfPage);
  await openStoreResponsibleUser(sfPage, store);
  return sfPage;
}

// Switches into the store responsible user and opens the contact request matching this run.
export async function openMatchingContactRequestNotification(page: Page, input: ContactRequestInput): Promise<Page> {
  let sfPage = await openCurrentUserDetail(page);
  sfPage = await clickLoginAsCurrentUserRecord(sfPage);
  sfPage = await waitForLoginAsSession(sfPage, 60000);
  await ensureStandardLightningApp(sfPage, requireEnv('SF_HOME_URL'));
  await waitForLightningShellReady(sfPage);

  await openContactRequestFromNotifications(
    sfPage,
    contactRequestNotificationPattern(input.firstName, input.lastName),
    new RegExp(escapeRegex(input.subject), 'i')
  );
  return sfPage;
}

// Login-as can initially land in Setup/recsession; normalize before using app-shell controls.
async function ensureStandardLightningApp(page: Page, sfHomeUrl: string): Promise<void> {
  if (/salesforce-setup\.com|\/lightning\/setup\/|\/visualforce\/recsession/i.test(page.url())) {
    await page.goto(sfHomeUrl, { waitUntil: 'domcontentloaded' });
  }
}

// Verifies all displayed Message client fields against submitted contact-request data.
export async function verifyContactRequestInSalesforce(
  page: Page,
  input: ContactRequestInput,
  rows: VerificationRow[]
): Promise<void> {
  await waitForMessageClientRecord(page);
  await waitForMessageClientHeaderReady(page);
  await waitForContactRequestDetailsReady(page);
  await verifyFieldValue(page, 'Enseigne', input.store, rows);
  await verifyFieldValue(page, 'Pr\u00E9nom', input.lastName, rows);
  await verifyFieldValue(page, 'Nom', input.firstName, rows);
  await verifyFieldValue(page, 'Adresse Mail', input.email, rows);
  await verifyFieldValue(page, 'T\u00E9l\u00E9phone', input.phone, rows);
  await verifyFieldValue(page, 'Objet', input.subject, rows);
  await verifyFieldValue(page, 'Description de la demande', input.message, rows);
}

// Builds password-reset environment/configuration values once per spec.
export function passwordResetConfig(data: GuestRegistrationData): PasswordResetConfig {
  const sfHomeUrl = requireEnv('SF_HOME_URL');
  return {
    sfHomeUrl,
    frontBaseUrl: process.env.SF_FRONT_BASE_URL?.trim() || process.env.BASE_URL?.trim() || sfHomeUrl,
    newPassword: requireEnv('SF_NEW_PASSWORD'),
    subjectKeyword: process.env.SF_RESET_MAIL_SUBJECT_KEYWORD?.trim() || 'reset',
    mailboxWaitMs: Number(process.env.SF_RESET_MAIL_WAIT_MS ?? '180000'),
    expectedFrontUserName:
      process.env.SF_RESET_EXPECTED_FRONT_USER_NAME?.trim() ||
      `${data.contact.firstName} ${data.contact.lastName}`,
  };
}

// Starts the mailbox lookup window for reset emails.
export function markResetEmailWindow(): Date {
  return new Date();
}

// Triggers BO reset password and verifies the recipient email.
export async function triggerBoResetPassword(
  activePage: Page,
  createdContactEmail: string
): Promise<{ activePage: Page; contactEmail: string }> {
  const resetPage = await withTimeout(
    triggerResetPasswordFromBo(activePage),
    90_000,
    'Timed out while navigating from Contact to Customer User and triggering BO Reset Password.'
  );
  const displayedEmail = await readDisplayedEmail(resetPage);
  if (!displayedEmail) {
    throw new Error('Reset confirmation page did not show a recipient email address.');
  }

  if (displayedEmail.toLowerCase() !== createdContactEmail.toLowerCase()) {
    throw new Error(`Reset recipient email "${displayedEmail}" is not the created customer email "${createdContactEmail}".`);
  }

  return { activePage: resetPage, contactEmail: displayedEmail };
}

// Retrieves the reset link from manual env or mailbox polling.
export async function retrieveResetLink(
  resetFlowStartedAt: Date,
  config: PasswordResetConfig,
  recipientEmail: string
): Promise<string> {
  return resolveResetLink({
    resetFlowStartedAt,
    subjectKeyword: config.subjectKeyword,
    mailboxWaitMs: config.mailboxWaitMs,
    recipientEmail,
  });
}

// Opens a reset link, applies the new password, and verifies the logged-in landing state.
export async function applyResetPasswordAndVerifyFront(
  page: Page,
  resetLink: string,
  config: PasswordResetConfig
): Promise<void> {
  await page.goto(resetLink, { waitUntil: 'domcontentloaded' });
  await applyNewPasswordFromResetPage(page, config.newPassword);
  await verifyFrontLoggedInAfterReset(page);
  await verifyFrontUserIdentity(page, config.expectedFrontUserName);
}

// Confirms the customer can log out and sign back in with the newly reset password.
export async function verifyFrontLoginWithResetPassword(
  page: Page,
  contactEmail: string,
  config: PasswordResetConfig
): Promise<void> {
  await logoutFromFront(page);
  await openFrontLoginStart(page, config.frontBaseUrl);
  await signInFromFront(page, contactEmail, config.newPassword);
  await verifyFrontLoggedInAfterReset(page);
  await verifyFrontUserIdentity(page, config.expectedFrontUserName);
  await logoutFromFront(page);
}

// Opens the associated contact and applies the requested Salesforce contact updates.
export async function updateAssociatedContactInSalesforce(
  page: Page,
  contactUpdate: AccountContactUpdateInput['contact'],
  rows: VerificationRow[]
): Promise<void> {
  await openFirstAssociatedContact(page);
  await updateContactFieldsAndVerify(page, contactUpdate, rows);
}

// Runs an operation with a clear timeout error and always clears the timer.
async function withTimeout<T>(operation: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timeoutId: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });

  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

// Extracts only registration page objects from the broader test fixture object.
function registrationPagesFrom(fixtures: RegistrationPages): RegistrationPages {
  return {
    homePage: fixtures.homePage,
    authPage: fixtures.authPage,
    registrationAccountPage: fixtures.registrationAccountPage,
    registrationCompanyPage: fixtures.registrationCompanyPage,
    registrationContactPage: fixtures.registrationContactPage,
    registrationReviewPage: fixtures.registrationReviewPage,
  };
}

// Fails fast when an update-only scenario is missing its update data fixture.
function requireAccountContactUpdateData(fixtures: RegistrationScenarioFixtures): AccountContactUpdateInput {
  if (!fixtures.accountContactUpdateData) {
    throw new Error('Account/contact update data fixture is required for this scenario step.');
  }
  return fixtures.accountContactUpdateData;
}

// Fails fast when a restrictive login-as step is called before the account URL is captured.
function requireRememberedAccountRecordUrl(accountRecordUrl: string): string {
  if (!accountRecordUrl) {
    throw new Error(
      'Account record URL is required for restrictive login-as flow. Call openCreatedAccountAndRememberUrl() first, or pass the URL explicitly.'
    );
  }
  return accountRecordUrl;
}

// Fails fast when post login-as assertions run before activation/rejection opened the login-as page.
function requireLoginAsPage(page: Page | null, context: string): Page {
  if (!page) {
    throw new Error(
      `Login-as Salesforce page is required for ${context} verification. Run the matching login-as action first, or pass the page explicitly.`
    );
  }
  return page;
}

// Fails fast when the reset page action is called before the reset link was retrieved.
function requireResetLink(resetLink: string): string {
  if (!resetLink) {
    throw new Error('Reset link is required. Call retrieveResetLink() first, or pass the reset link explicitly.');
  }
  return resetLink;
}

export { attachPng };
