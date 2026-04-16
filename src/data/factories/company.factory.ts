export type FrenchCompanyProfile = {
  denominationCommerciale: string;
  enseigneCommerciale: string;
};

// Returns the result of 'generateFrenchCompanyProfile'.
export function generateFrenchCompanyProfile(): FrenchCompanyProfile {
  const nameParts = [
    'Nova',
    'Atlas',
    'Horizon',
    'Etoile',
    'Alpha',
    'Omni',
    'Vertex',
    'Lumiere',
    'Hexa',
    'Optima',
    'Innovexa',
    'Eurovia',
    'Synergia',
    'Proxima',
  ];

  const sectors = [
    'Solutions',
    'Consulting',
    'Industrie',
    'Distribution',
    'Services',
    'Digital',
    'Technologies',
    'Logistique',
    'Alimentaire',
    'Batiment',
  ];

  const legalForms = ['SARL', 'SAS', 'SASU', 'EURL'];
  const random = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

  const baseName = random(nameParts);
  const sector = random(sectors);
  const legalForm = random(legalForms);

  return {
    denominationCommerciale: `${baseName} ${sector} ${legalForm}`,
    enseigneCommerciale: `${baseName} ${sector}`,
  };
}
