import type { Page, TestInfo } from '@playwright/test';
import { optionalOnTimeout } from './soft-failure.util';

// Attaches URL and screenshot artifacts when setup/auth steps fail.
export async function attachSetupDiagnostics(
  testInfo: TestInfo,
  page: Page,
  step: string,
  error: unknown
): Promise<void> {
  const currentUrl = safeReadUrl(page);
  const errorMessage = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const body = [
    `step: ${step}`,
    `url: ${currentUrl}`,
    `error: ${errorMessage}`,
    `timestamp: ${new Date().toISOString()}`,
  ].join('\n');

  await testInfo.attach(`setup-diagnostics-${step}.txt`, {
    body,
    contentType: 'text/plain',
  });

  if (!page.isClosed()) {
    const screenshot = await optionalOnTimeout(`Setup diagnostics screenshot capture failed for step "${step}"`, () =>
      page.screenshot({ fullPage: true })
    );
    if (screenshot) {
      await testInfo.attach(`setup-diagnostics-${step}.png`, {
        body: screenshot,
        contentType: 'image/png',
      });
    }
  }
}

// Reads URL safely even if the page is closing.
function safeReadUrl(page: Page): string {
  try {
    if (page.isClosed()) return 'about:blank (page closed)';
    return page.url();
  } catch (error) {
    return `unavailable (${String(error)})`;
  }
}
