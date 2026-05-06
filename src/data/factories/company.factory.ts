import { randomItem } from '../../utils/random.util';

export type FrenchCompanyProfile = {
  denominationCommerciale: string;
  enseigneCommerciale: string;
};
// Builds or transforms data for generate french company profile.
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

  const baseName = randomItem(nameParts, 'company.base-name');
  const sector = randomItem(sectors, 'company.sector');
  const legalForm = randomItem(legalForms, 'company.legal-form');

  return {
    denominationCommerciale: `${baseName} ${sector} ${legalForm}`,
    enseigneCommerciale: `${baseName} ${sector}`,
  };
}

