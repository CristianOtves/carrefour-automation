import { test as base, expect } from '@playwright/test';
import { generateFrenchCompanyProfile } from '../data/factories/company.factory';
import { generateRegistrationContactProfile } from '../data/factories/contact.factory';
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

export const test = base.extend<{
  guestRegistrationData: GuestRegistrationData;
  contactStoreRequestData: ContactStoreRequestData;
}>({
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
});

export { expect };
