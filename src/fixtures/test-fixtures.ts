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

export const test = base.extend<{ guestRegistrationData: GuestRegistrationData }>({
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
});

export { expect };
