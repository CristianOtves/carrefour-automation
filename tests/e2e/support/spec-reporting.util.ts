import { expect, test as pwTest, type Page } from '@playwright/test';
import { buildVerificationSummary, type VerificationRow } from '../../../src/utils/sf-registration-verification.util';
import { attachSetupDiagnostics } from '../../../src/utils/test-diagnostics.util';

// Reads required environment variable or throws a clear error.
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name} in environment.`);
  }
  return value;
}

// Captures current URL through a helper so specs avoid direct page.url() access.
export function currentUrl(page: Page): string {
  return page.url();
}

// Attaches a png artifact to the current test report.
export async function attachPng(artifactName: string, body: Buffer): Promise<void> {
  await pwTest.info().attach(artifactName, {
    body,
    contentType: 'image/png',
  });
}

// Attaches markdown summary and returns it for downstream assertions.
export async function attachVerificationSummary(rows: VerificationRow[]): Promise<string> {
  const summary = buildVerificationSummary(rows);
  await pwTest.info().attach('sf-entered-vs-verified.md', {
    body: summary,
    contentType: 'text/markdown',
  });
  return summary;
}

// Attaches setup/auth diagnostics artifact bundle.
export async function attachSetupDiagnosticsArtifacts(page: Page, step: string, error: unknown): Promise<void> {
  await attachSetupDiagnostics(pwTest.info(), page, step, error);
}

// Asserts that verification rows contain no mismatches.
export function assertNoVerificationMismatches(rows: VerificationRow[], summary: string): void {
  const mismatches = rows.filter((row) => row.status === 'MISMATCH');
  expect(
    mismatches,
    `Found ${mismatches.length} mismatch(es) between entered and verified values.\n${summary}`
  ).toEqual([]);
}
