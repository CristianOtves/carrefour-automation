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

  const isMale = Math.random() > 0.5;
  const firstName = isMale
    ? maleFirstNames[Math.floor(Math.random() * maleFirstNames.length)]
    : femaleFirstNames[Math.floor(Math.random() * femaleFirstNames.length)];

  const salutation: FrenchContact['salutation'] = isMale ? 'M' : 'MME';
  const lastName = lastNames[Math.floor(Math.random() * lastNames.length)];

  return { salutation, firstName, lastName };
}
// Builds or transforms data for generate french phones.
export function generateFrenchPhones(): FrenchPhones {
  const randomDigits = (length: number) =>
    Array.from({ length }, () => Math.floor(Math.random() * 10)).join('');

  const landlinePrefixes = ['01', '02', '03', '04', '05'];
  const mobilePrefixes = ['06', '07'];

  const landline =
    landlinePrefixes[Math.floor(Math.random() * landlinePrefixes.length)] + randomDigits(8);
  const mobile =
    mobilePrefixes[Math.floor(Math.random() * mobilePrefixes.length)] + randomDigits(8);

  return { landline, mobile };
}
// Builds or transforms data for generate unique email.
export function generateUniqueEmail(): string {
  const base = process.env.TEST_EMAIL_BASE?.trim() || 'carrefour.automation';
  const rawDomain = process.env.TEST_EMAIL_DOMAIN?.trim() || 'gmail.com';
  const domain = rawDomain.startsWith('@') ? rawDomain : `@${rawDomain}`;
  const randomNumber = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
  return `${base}+${randomNumber}${domain}`;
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

