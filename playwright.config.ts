import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
function loadEnvFromFile(fileName: string): void {
  const envPath = path.resolve(__dirname, fileName);
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, 'utf-8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const separatorIndex = line.indexOf('=');
    if (separatorIndex <= 0) continue;

    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function resolveEnvironmentName(): string {
  const environment = (process.env.ENVIRONMENT || 'uat').trim().toLowerCase();
  if (!['uat', 'preprod'].includes(environment)) {
    throw new Error(`Unsupported ENVIRONMENT "${environment}". Expected "uat" or "preprod".`);
  }
  return environment;
}

const environment = resolveEnvironmentName();
loadEnvFromFile(`.env.${environment}`);
loadEnvFromFile('.env');
loadEnvFromFile('.env.local');

const baseURL =
  process.env.BASE_URL ?? 'https://promocash--uat.sandbox.my.site.com';
const defaultTimeout = Number(process.env.DEFAULT_TIMEOUT ?? 120000);
const headless = (process.env.HEADLESS ?? 'true').toLowerCase() === 'true';
const slowMo = Number(process.env.SLOW_MO ?? 0);

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './tests',
  timeout: defaultTimeout,
  /* Run tests sequentially for Salesforce stability. */
  fullyParallel: false,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Use a single worker across all environments. */
  workers: 1,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: [
    ['list'],
    [
      'html',
      {
        open: 'always',
        outputFolder: 'playwright-report',
        title: 'PW-TestPilot Client Report',
      },
    ],
    ['./Reporting/reporters/test-run-tracker-reporter.ts'],
  ],
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('')`. */
    baseURL,

    /* Collect trace only when it helps diagnose a failure. */
    trace: 'retain-on-failure',
    /* Capture visual evidence for failures across the project. */
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    headless,
    launchOptions: {
      slowMo, // delay between actions
    },
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'setup',
      testMatch: /.*auth\.setup\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'chromium',
      dependencies: ['setup'],
      testIgnore: [/.*auth\.setup\.ts/],
      use: {
        ...devices['Desktop Chrome'],
        storageState: 'playwright/.auth/sf-user.json',
      },
    },

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 12'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },
  ],

  /* Run your local dev server before starting the tests */
  // webServer: {
  //   command: 'npm run start',
  //   url: 'http://localhost:3000',
  //   reuseExistingServer: !process.env.CI,
  // },
});
