import { test as base, expect, type Page } from '@playwright/test';
import { AuthPage } from '../pages/auth.page';
import { HomePage } from '../pages/home.page';
import { RegistrationAccountPage } from '../pages/registration-account.page';
import { RegistrationCompanyPage } from '../pages/registration-company.page';
import { RegistrationContactPage } from '../pages/registration-contact.page';
import { RegistrationReviewPage } from '../pages/registration-review.page';
import { generateFrenchCompanyProfile } from '../data/factories/company.factory';
import {
  generateFrenchContact,
  generateFrenchPhones,
  generateRegistrationContactProfile,
  generateUniqueEmail,
} from '../data/factories/contact.factory';
import { generateValidSiret } from '../data/factories/identity.factory';
import { pickRandomStoreAddress } from '../data/factories/store-address.factory';
import {
  REGISTRATION_UPLOAD_FILE_NAME,
  REGISTRATION_UPLOAD_FILE_PATH,
} from '../data/static/upload.constants';
import { getRecentPastDateFR } from '../utils/date.util';
import {
  buildContactRequestInput,
  CONTACT_STORE_POOL_DEFAULT,
  pickRandomStore,
  type ContactRequestInput,
} from '../utils/contact-form.util';
import { cleanupLoginAsSessions } from '../utils/sf-login-as.util';
import { escapeRegex, randomDigitsUpTo } from '../utils/random.util';

type GuestRegistrationData = {
  account: {
    siret: string;
    streetNumber: string;
    streetName: string;
    postalCode: string;
    city: string;
    postalCitySuggestion: RegExp;
  };
  company: {
    company: ReturnType<typeof generateFrenchCompanyProfile>;
    activityStartDate: string;
    filePath: string;
    expectedFileName: string;
  };
  contact: ReturnType<typeof generateRegistrationContactProfile>;
};

type ContactStoreRequestData = {
  store: string;
  input: ContactRequestInput;
  seed?: string;
};

type AccountContactUpdateData = {
  account: {
    siret: string;
    landline: string;
    comments: string;
  };
  contact: {
    firstName: string;
    lastName: string;
    mobile: string;
    email: string;
  };
};

export const test = base.extend<{
  page: Page;
  homePage: HomePage;
  authPage: AuthPage;
  registrationAccountPage: RegistrationAccountPage;
  registrationCompanyPage: RegistrationCompanyPage;
  registrationContactPage: RegistrationContactPage;
  registrationReviewPage: RegistrationReviewPage;
  guestRegistrationData: GuestRegistrationData;
  contactStoreRequestData: ContactStoreRequestData;
  accountContactUpdateData: AccountContactUpdateData;
}>({
  page: async ({ page }, use) => {
    await use(page);
    await cleanupLoginAsSessions(page.context());
  },
  homePage: async ({ page }, use) => {
    await use(new HomePage(page));
  },
  authPage: async ({ page }, use) => {
    await use(new AuthPage(page));
  },
  registrationAccountPage: async ({ page }, use) => {
    await use(new RegistrationAccountPage(page));
  },
  registrationCompanyPage: async ({ page }, use) => {
    await use(new RegistrationCompanyPage(page));
  },
  registrationContactPage: async ({ page }, use) => {
    await use(new RegistrationContactPage(page));
  },
  registrationReviewPage: async ({ page }, use) => {
    await use(new RegistrationReviewPage(page));
  },
  guestRegistrationData: async ({}, use) => {
    const storeAddress = pickRandomStoreAddress();

    await use({
      account: {
        siret: generateValidSiret(),
        streetNumber: randomDigitsUpTo(5),
        streetName: storeAddress.streetName,
        postalCode: storeAddress.postalCode,
        city: storeAddress.city,
        postalCitySuggestion: new RegExp(`Code Postal.*${escapeRegex(storeAddress.city)}`, 'i'),
      },
      company: {
        company: generateFrenchCompanyProfile(),
        activityStartDate: getRecentPastDateFR(),
        filePath: REGISTRATION_UPLOAD_FILE_PATH,
        expectedFileName: REGISTRATION_UPLOAD_FILE_NAME,
      },
      contact: generateRegistrationContactProfile(),
    });
  },
  contactStoreRequestData: async ({}, use) => {
    const seed = process.env.CONTACT_REQUEST_SEED?.trim() || undefined;
    const storeOverride = process.env.CONTACT_REQUEST_STORE?.trim();
    const poolFromEnv = process.env.CONTACT_REQUEST_STORES
      ?.split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const stores = poolFromEnv && poolFromEnv.length > 0 ? poolFromEnv : [...CONTACT_STORE_POOL_DEFAULT];

    const store = storeOverride && storeOverride.length > 0 ? storeOverride : pickRandomStore(stores, seed);
    const input = buildContactRequestInput(store, seed);

    await use({
      store,
      input,
      seed,
    });
  },
  accountContactUpdateData: async ({}, use) => {
    const updateContact = generateFrenchContact();
    const updatePhones = generateFrenchPhones();
    const siret = generateValidSiret();
    const commentsToken = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 12);

    await use({
      account: {
        siret,
        landline: updatePhones.landline,
        comments: `Automation update ${commentsToken}`,
      },
      contact: {
        firstName: updateContact.firstName,
        lastName: updateContact.lastName,
        mobile: updatePhones.mobile,
        email: generateUniqueEmail(),
      },
    });
  },
});

export { expect };
