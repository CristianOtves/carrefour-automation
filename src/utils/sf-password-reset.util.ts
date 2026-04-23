import { expect, type Page } from '@playwright/test';
import { waitForSalesforceResetLinkFromGraph } from './sf-reset-email.util';

// Opens Contact list and then the target contact record using email contains search.
export async function openContactByEmailContains(page: Page, emailContains: string): Promise<void> {
  await page.goto('/lightning/o/Contact/list', { waitUntil: 'domcontentloaded' });

  const listSearch = page
    .locator('input[placeholder*="Search this list"], input[placeholder*="Rechercher dans cette liste"]')
    .first();
  await expect(listSearch).toBeVisible({ timeout: 30000 });
  await listSearch.fill(emailContains);
  await listSearch.press('Enter');

  const contactLink = page
    .locator('[role="row"], tr')
    .filter({ hasText: new RegExp(escapeRegex(emailContains), 'i') })
    .locator('a[href*="/lightning/r/Contact/"], a[href*="/lightning/r/003"]')
    .first();
  await expect(contactLink).toBeVisible({ timeout: 30000 });
  await contactLink.click();
  await page.waitForURL(/\/lightning\/r\/(?:Contact|003)\//i, { timeout: 30000 });
}

// Clicks "Afficher l'utilisateur client" action from current contact page.
export async function clickAfficherUtilisateurClient(page: Page): Promise<void> {
  const action = await pickVisible(
    page.getByRole('button', { name: /Afficher l'utilisateur client|Afficher utilisateur client|Show Customer User/i }).first(),
    page.getByRole('link', { name: /Afficher l'utilisateur client|Afficher utilisateur client|Show Customer User/i }).first()
  );

  await action.click();
}

// Clicks "Réinitialiser le mot de passe", confirms popup, and validates reset-init message.
export async function triggerResetPasswordFromBo(page: Page): Promise<void> {
  const resetAction = await pickVisible(
    page.getByRole('button', { name: /R(?:e|\u00e9)initialiser le mot de passe|Reset Password/i }).first(),
    page.getByRole('link', { name: /R(?:e|\u00e9)initialiser le mot de passe|Reset Password/i }).first()
  );
  await resetAction.click();

  const okButton = page.getByRole('button', { name: /^OK$|^Confirmer$|^Valider$/i }).first();
  if (await okButton.isVisible().catch(() => false)) {
    await okButton.click();
  }

  await expect(
    page.getByText(
      /Un nouveau mot de passe a .* envoy.* par e-mail .* saisir un nouveau mot de passe .* premi.* connexion|A new password has been sent/i
    ).first()
  ).toBeVisible({ timeout: 30000 });
}

// Reads the email displayed on the Salesforce message page when present.
export async function readDisplayedEmail(page: Page): Promise<string | null> {
  const emailText = page.locator('text=/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/').first();
  if (!(await emailText.isVisible().catch(() => false))) return null;
  const raw = (await emailText.innerText().catch(() => '')).trim();
  return raw || null;
}

// Returns reset link either from manual env var or by polling mailbox via Graph.
export async function resolveResetLink(options: {
  resetFlowStartedAt: Date;
  subjectKeyword: string;
  mailboxWaitMs: number;
}): Promise<string> {
  const manualLink = process.env.SF_RESET_LINK_MANUAL?.trim();
  if (manualLink) {
    return manualLink;
  }

  return waitForSalesforceResetLinkFromGraph({
    timeoutMs: options.mailboxWaitMs,
    subjectKeyword: options.subjectKeyword,
    receivedAfter: options.resetFlowStartedAt,
  });
}

// Completes reset page by clicking reset button and filling new+confirm password.
export async function applyNewPasswordFromResetPage(page: Page, newPassword: string): Promise<void> {
  const resetPageButton = page.getByRole('button', { name: /R(?:e|\u00e9)initialiser le mot de passe|Reset Password/i }).first();
  if (await resetPageButton.isVisible().catch(() => false)) {
    await resetPageButton.click();
  }

  const passwordInputs = page.locator('input[type="password"]');
  await expect(passwordInputs.first()).toBeVisible({ timeout: 30000 });
  await passwordInputs.first().fill(newPassword);
  await passwordInputs.nth(1).fill(newPassword);

  const confirmButton = page
    .getByRole('button', { name: /R(?:e|\u00e9)initialiser le mot de passe|Change Password|Enregistrer|Save|Valider|Submit/i })
    .first();
  await confirmButton.click();
}

// Validates successful login/home redirection after password reset.
export async function verifyFrontLoggedInAfterReset(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const url = page.url();
        if (/\/lightning\/|\/promocash\/|\/home/i.test(url)) return true;
        const loggedInMarker = page.getByText(/Mon compte|D(?:e|\u00e9)connexion|Se d(?:e|\u00e9)connecter|Accueil/i).first();
        return loggedInMarker.isVisible().catch(() => false);
      },
      {
        timeout: 45000,
        intervals: [250, 500, 1000, 2000],
        message: 'Waiting for successful post-reset logged-in landing state.',
      }
    )
    .toBe(true);
}

// Validates that expected user identity text appears in front header/account area.
export async function verifyFrontUserIdentity(page: Page, expectedUserName: string): Promise<void> {
  const pattern = new RegExp(escapeRegex(expectedUserName).replace(/\s+/g, '\\s+'), 'i');
  await expect
    .poll(
      async () => {
        const textMatch = page.getByText(pattern).first();
        if (await textMatch.isVisible().catch(() => false)) return true;

        const accountMenu = page.getByRole('button', { name: pattern }).first();
        if (await accountMenu.isVisible().catch(() => false)) return true;

        const accountLink = page.getByRole('link', { name: pattern }).first();
        return accountLink.isVisible().catch(() => false);
      },
      {
        timeout: 30000,
        intervals: [250, 500, 1000, 2000],
        message: `Waiting for expected front user identity "${expectedUserName}" to be visible.`,
      }
    )
    .toBe(true);
}

// Logs out from front channel (best-effort).
export async function logoutFromFront(page: Page): Promise<void> {
  const logoutControl = await pickVisible(
    page.getByRole('link', { name: /Se d(?:e|\u00e9)connecter|D(?:e|\u00e9)connexion|Logout|Log out/i }).first(),
    page.getByRole('button', { name: /Se d(?:e|\u00e9)connecter|D(?:e|\u00e9)connexion|Logout|Log out/i }).first()
  );
  await logoutControl.click();
}

// Signs in from Front with provided email/password (best-effort generic selectors).
export async function signInFromFront(page: Page, email: string, password: string): Promise<void> {
  const signInLink = page.getByRole('link', { name: /Se connecter|Sign in|Connexion/i }).first();
  if (await signInLink.isVisible().catch(() => false)) {
    await signInLink.click();
  }

  const usernameInput = await pickVisible(
    page.getByRole('textbox', { name: /E-?mail|Email|Identifiant|Username/i }).first(),
    page.locator('input[type="email"], input[name*="user"], input[name*="email"]').first()
  );
  await usernameInput.fill(email);

  const passwordInput = page.locator('input[type="password"]').first();
  await passwordInput.fill(password);

  const submit = await pickVisible(
    page.getByRole('button', { name: /Se connecter|Connexion|Login|Sign in/i }).first(),
    page.locator('input[type="submit"]').first()
  );
  await submit.click();
}

// Clicks "Se connecter en tant que" on contact/user context and validates connected mode markers.
export async function loginAsFromBoAndVerifyConnectedMode(page: Page): Promise<void> {
  const loginAsAction = await pickVisible(
    page.getByRole('button', { name: /Se connecter en tant que|Login as|Connexion en tant que/i }).first(),
    page.getByRole('link', { name: /Se connecter en tant que|Login as|Connexion en tant que/i }).first()
  );
  await loginAsAction.click();

  await expect(
    await pickVisible(
      page.getByText(/Connect.* en tant que|Logged in as|mode connect/i).first(),
      page.getByRole('link', { name: /Se d.*connecter en tant que|Log out as|Logout as/i }).first()
    )
  ).toBeVisible({ timeout: 45000 });
}

// Picks the first visible locator among candidates, falling back to the first candidate.
async function pickVisible<T extends { isVisible: (...args: unknown[]) => Promise<boolean> }>(...locators: T[]): Promise<T> {
  for (const locator of locators) {
    if (await locator.isVisible().catch(() => false)) return locator;
  }
  if (locators.length === 0) {
    throw new Error('No locator candidates were provided.');
  }
  return locators[0];
}

// Escapes text for safe regex construction.
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
