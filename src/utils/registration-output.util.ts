import fs from 'node:fs';
import path from 'node:path';

export type RegistrationOutput = {
  createdAt: string;
  companyName: string;
  contactEmail: string;
  siret: string;
  city: string;
};

export const REGISTRATION_OUTPUT_PATH = path.resolve(
  __dirname,
  '../../artifacts/registration-output/latest-registration.json'
);
// Handles write registration output for the current workflow.
export function writeRegistrationOutput(data: RegistrationOutput): void {
  const dir = path.dirname(REGISTRATION_OUTPUT_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(REGISTRATION_OUTPUT_PATH, JSON.stringify(data, null, 2), 'utf-8');
}
// Retrieves read registration output from the current context.
export function readRegistrationOutput(): RegistrationOutput {
  if (!fs.existsSync(REGISTRATION_OUTPUT_PATH)) {
    throw new Error(
      `Registration output not found at ${REGISTRATION_OUTPUT_PATH}. Run the guest registration test first.`
    );
  }

  const raw = fs.readFileSync(REGISTRATION_OUTPUT_PATH, 'utf-8');
  return JSON.parse(raw) as RegistrationOutput;
}

