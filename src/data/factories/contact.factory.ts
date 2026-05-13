import { controlledRandom, randomItem } from '../../utils/random.util';

const generatedEmailSuffixes = new Set<string>();

export type FrenchContact = {
  salutation: 'M' | 'MME';
  firstName: string;
  lastName: string;
};

export type FrenchPhones = {
  landline: string;
  mobile: string;
};
// Builds or transforms data for generate french contact.
export function generateFrenchContact(): FrenchContact {
  const maleFirstNames = ['Julien', 'Thomas', 'Lucas', 'Pierre', 'Nicolas', 'Antoine'];
  const femaleFirstNames = ['Sophie', 'Camille', 'Claire', 'Marie', 'Laura', 'Julie'];
  const lastNames = ['Morel', 'Dubois', 'Lefevre', 'Girard', 'Lambert', 'Roux', 'Fontaine', 'Chevalier'];

  const isMale = controlledRandom('contact.gender') > 0.5;
  const firstName = isMale
    ? randomItem(maleFirstNames, 'contact.male-first-name')
    : randomItem(femaleFirstNames, 'contact.female-first-name');

  const salutation: FrenchContact['salutation'] = isMale ? 'M' : 'MME';
  const lastName = randomItem(lastNames, 'contact.last-name');

  return { salutation, firstName, lastName };
}
// Builds or transforms data for generate french phones.
export function generateFrenchPhones(): FrenchPhones {
  const randomDigits = (length: number) =>
    Array.from({ length }, (_, index) => Math.floor(controlledRandom(`phone.digit.${index}`) * 10)).join('');

  const landlinePrefixes = ['01', '02', '03', '04', '05'];
  const mobilePrefixes = ['06', '07'];

  const landline =
    randomItem(landlinePrefixes, 'phone.landline-prefix') + randomDigits(8);
  const mobile =
    randomItem(mobilePrefixes, 'phone.mobile-prefix') + randomDigits(8);

  return { landline, mobile };
}
// Builds or transforms data for generate unique email.
export function generateUniqueEmail(): string {
  const mailboxEmail = process.env.MAIL_IMAP_USERNAME?.trim();
  const mailboxParts = mailboxEmail?.match(/^([^@]+)@(.+)$/);
  const base = process.env.TEST_EMAIL_BASE?.trim() || mailboxParts?.[1] || 'cristithetester';
  const rawDomain = process.env.TEST_EMAIL_DOMAIN?.trim() || mailboxParts?.[2] || 'gmail.com';
  const domain = rawDomain.startsWith('@') ? rawDomain : `@${rawDomain}`;
  return `${base}+${buildUniqueEmailSuffix()}${domain}`;
}

export type RegistrationContactProfile = FrenchContact &
  FrenchPhones & {
    email: string;
  };
// Builds or transforms data for generate registration contact profile.
export function generateRegistrationContactProfile(): RegistrationContactProfile {
  const contact = generateFrenchContact();
  const phones = generateFrenchPhones();
  const email = generateUniqueEmail();

  return {
    salutation: contact.salutation,
    firstName: contact.firstName,
    lastName: contact.lastName,
    landline: phones.landline,
    mobile: phones.mobile,
    email,
  };
}

function buildUniqueEmailSuffix(): string {
  const timestampToken = String(Date.now()).slice(-10).padStart(10, '0');

  for (let offset = 0; offset < 100; offset++) {
    const candidate = String((Number(timestampToken) + offset) % 10_000_000_000).padStart(10, '0');
    if (!generatedEmailSuffixes.has(candidate)) {
      generatedEmailSuffixes.add(candidate);
      return candidate;
    }
  }

  const fallback = String(Math.floor(controlledRandom('contact.email-suffix') * 10_000_000_000)).padStart(10, '0');
  generatedEmailSuffixes.add(fallback);
  return fallback;
}
