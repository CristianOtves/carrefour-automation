export type StoreAddress = {
  city: string;
  streetName: string;
  postalCode: string;
};

const STORE_ADDRESSES: StoreAddress[] = [
  {
    city: 'BORDEAUX',
    streetName: 'QUAI DE PALUDATE MIN DE PRIENNE',
    postalCode: '33096',
  },
  {
    city: 'BOULOGNE',
    streetName: 'ZI DE L INQUETERIE',
    postalCode: '62200',
  },
  {
    city: 'CHARTRES',
    streetName: 'RUE DE SOURS',
    postalCode: '28000',
  },
  {
    city: 'TOULOUSE',
    streetName: 'AVENUE DES ETATS UNIS',
    postalCode: '31200',
  },
  {
    city: 'NIMES',
    streetName: 'RUE NICOLAS APPERT',
    postalCode: '30000',
  },
  {
    city: 'ANGERS',
    streetName: 'AVENUE JEAN JOXE M I N',
    postalCode: '49109',
  },
  {
    city: 'DIJON',
    streetName: 'RUE DE L ASPIRANT BUFFET',
    postalCode: '21000',
  },
  {
    city: 'LIMOGES',
    streetName: 'RUE NICOLAS APPERT ZI NORD',
    postalCode: '87280',
  },
  {
    city: 'VALENCE',
    streetName: 'AVENUE DES AUREATS ZONE INDUSTRIELLE SUD',
    postalCode: '26000',
  },
  {
    city: 'NARBONNE',
    streetName: 'RUE DE PLAISANCE ZI DE PLAISANCE',
    postalCode: '11100',
  },
];

// Use a deterministic default to avoid flaky "Nom Magasin" resolution.
const DEFAULT_STABLE_CITY = 'BOULOGNE';
// Retrieves pick random store address from the current context.
export function pickRandomStoreAddress(preferredCity?: string): StoreAddress {
  const cityFromEnv = process.env.STORE_CITY?.trim();
  const targetCity = (preferredCity ?? cityFromEnv ?? DEFAULT_STABLE_CITY).toUpperCase();

  const preferred = STORE_ADDRESSES.find((item) => item.city.toUpperCase() === targetCity);
  if (preferred) return preferred;

  // Fallback to deterministic stable city if unknown override is provided.
  const stable = STORE_ADDRESSES.find((item) => item.city.toUpperCase() === DEFAULT_STABLE_CITY);
  if (stable) return stable;

  // Last-resort fallback to keep function total.
  return STORE_ADDRESSES[0];
}

