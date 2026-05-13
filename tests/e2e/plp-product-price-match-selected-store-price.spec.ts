import { expect, type Locator, type Page, test } from '@playwright/test';
import { getSalesforceB2BPriceForStoreProduct, parsePrice } from '../../src/utils/sf-b2b-price.util';
import { normalizeInline } from '../../src/utils/text.util';
import { createBddSteps } from './support/bdd-steps.util';

type PlpProductSnapshot = {
  ifls: string;
  price: number;
  rawPrice: string;
};

test.describe('PLP Product Prices', () => {
  test('The PLP must display the prices corresponding to the product offers of the selected store', async ({
    page,
  }, testInfo) => {
    const { Given, When, Then, And } = createBddSteps((title, body) => test.step(title, body));
    let selectedStoreCode = '';
    let product: PlpProductSnapshot | undefined;
    let salesforcePrice = 0;
    let salesforceQuery = '';

    await Given('a logged storefront user has a selected favorite store', async () => {
      await page.goto('/promocash/');
      await loginToStorefront(page);
      selectedStoreCode = await resolveSelectedStoreCode(page);
    });

    await When('the user opens the Textile PLP', async () => {
      await page.getByRole('button', { name: 'Non alimentaire' }).click();
      await page.getByRole('button', { name: 'TEXTILE' }).click();
      await page.getByRole('link', { name: 'Tous' }).click();
      await expect(page).toHaveURL(/textile/i);
    });

    await And('the target PLP product price and IFLS are captured', async () => {
      product = await getPlpProduct(page);
    });

    await And('Salesforce B2B returns the product offer price for the selected store', async () => {
      const capturedProduct = requireCapturedProduct(product);
      const result = await getSalesforceB2BPriceForStoreProduct({
        productIfls: capturedProduct.ifls,
        storeCode: selectedStoreCode,
      });
      salesforcePrice = result.price;
      salesforceQuery = result.query;
    });

    await Then('the storefront PLP price matches the Salesforce B2B product offer price', async () => {
      const capturedProduct = requireCapturedProduct(product);
      await testInfo.attach('plp-price-salesforce-comparison.json', {
        body: JSON.stringify(
          {
            productIfls: capturedProduct.ifls,
            selectedStoreCode,
            storefrontRawPrice: capturedProduct.rawPrice,
            storefrontPrice: capturedProduct.price,
            salesforcePrice,
            salesforceQuery,
          },
          null,
          2
        ),
        contentType: 'application/json',
      });

      expect(capturedProduct.price, priceMismatchMessage(capturedProduct, selectedStoreCode, salesforcePrice)).toBeCloseTo(
        salesforcePrice,
        2
      );
    });
  });
});

async function loginToStorefront(page: Page): Promise<void> {
  await page.locator('.slds-media p', { hasText: 'Se connecter' }).click();

  const username = requiredEnv('APP_USERNAME');
  const password = requiredEnv('APP_PASSWORD');
  const emailInput = await firstVisibleLocator(page, [
    page.getByLabel(/e-?mail|courriel|adresse/i),
    page.locator('input[type="email"]'),
    page.locator('#input-52'),
  ]);
  const passwordInput = await firstVisibleLocator(page, [
    page.getByLabel(/mot de passe|password/i),
    page.locator('input[type="password"]'),
    page.locator('#input-54'),
  ]);

  await emailInput.fill(username);
  await passwordInput.fill(password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.locator('.menu-trigger-p')).toBeVisible();
}

async function resolveSelectedStoreCode(page: Page): Promise<string> {
  const storeCodeOverride = process.env.SF_B2B_STORE_CODE?.trim() || process.env.STORE_CITY?.trim();
  if (storeCodeOverride) return storeCodeOverride;

  const selectedStoreText = await optionalInnerText(page.locator('.selected-store, [data-testid="selected-store"]').first());
  const selectedStoreCode = normalizeInline(selectedStoreText);
  if (selectedStoreCode) return selectedStoreCode;

  throw new Error(
    'Unable to resolve selected store. Set SF_B2B_STORE_CODE, or add a visible selected-store/data-testid="selected-store" element.'
  );
}

async function getPlpProduct(page: Page): Promise<PlpProductSnapshot> {
  const productList = page.getByRole('listbox');
  await expect(productList).toBeVisible();

  const targetIfls = process.env.PLP_PRODUCT_IFLS?.trim();
  const productOption = targetIfls
    ? productList.getByRole('option').filter({ hasText: new RegExp(`IFLS\\s+${escapeRegex(targetIfls)}\\b`, 'i') }).first()
    : productList.getByRole('option').first();
  await expect(productOption).toBeVisible();

  let snapshot: PlpProductSnapshot | undefined;
  await expect
    .poll(
      async () => {
        snapshot = await readPlpProductSnapshot(productOption, productList, targetIfls).catch(() => undefined);
        return Boolean(snapshot);
      },
      {
      timeout: 30000,
      intervals: [500, 1000, 2000],
      message: `Waiting for PLP product ${targetIfls ?? 'first visible product'} to expose a price.`,
      }
    )
    .toBeTruthy();

  return requireCapturedProduct(snapshot);
}

async function readPlpProductSnapshot(
  productOption: Locator,
  productList: Locator,
  targetIfls: string | undefined
): Promise<PlpProductSnapshot> {
  const productText = normalizeInline(await productOption.innerText());
  const productSnapshot = await productOption.ariaSnapshot().catch(() => '');
  const productListSnapshot = await productList.ariaSnapshot().catch(() => '');
  const ifls = extractIfls(productText) || extractIfls(productSnapshot) || targetIfls || '';
  const rawPrice =
    extractRawPrice(productText) ||
    extractRawPrice(productSnapshot) ||
    extractRawPriceForIfls(productListSnapshot, ifls) ||
    (await extractDescendantPrice(productOption)) ||
    (await extractVisiblePrice(productOption));
  const price = parsePrice(rawPrice);

  if (!ifls) throw new Error(`Unable to capture product IFLS from PLP text: "${productText}"`);
  if (!Number.isFinite(price)) throw new Error(`Unable to parse PLP product price: "${rawPrice}"`);

  return { ifls, price, rawPrice };
}

function extractIfls(productText: string): string {
  return productText.match(/\bIFLS\s+(\d+)\b/i)?.[1] ?? '';
}

function extractRawPrice(productText: string): string {
  return productText.match(/\b\d+(?:[\s,.]\d{2})?\s*€/)?.[0] ?? '';
}

function extractRawPriceForIfls(snapshot: string, ifls: string): string {
  if (!ifls) return '';
  const productLine = snapshot.split(/\r?\n/).find((line) => new RegExp(`IFLS\\s+${escapeRegex(ifls)}\\b`, 'i').test(line));
  return productLine ? extractRawPrice(productLine) : '';
}

async function extractVisiblePrice(productOption: Locator): Promise<string> {
  const priceText = productOption.getByText(/\d+(?:[\s,.]\d{2})?\s*€/).first();
  if (!(await priceText.isVisible().catch(() => false))) return '';
  return normalizeInline(await priceText.innerText());
}

async function extractDescendantPrice(productOption: Locator): Promise<string> {
  const descendantTexts = await productOption.locator('*').allTextContents().catch(() => []);

  for (const text of descendantTexts.map(normalizeInline)) {
    const price = extractRawPrice(text);
    if (price) return price;
  }

  return '';
}

async function firstVisibleLocator(page: Page, locators: Locator[]): Promise<Locator> {
  for (const locator of locators) {
    if (await locator.first().isVisible().catch(() => false)) return locator.first();
  }

  throw new Error(`None of the candidate locators were visible on ${page.url()}`);
}

async function optionalInnerText(locator: Locator): Promise<string> {
  if (!(await locator.isVisible().catch(() => false))) return '';
  return locator.innerText();
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required env var ${name}.`);
  return value;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function priceMismatchMessage(product: PlpProductSnapshot, storeCode: string, salesforcePrice: number): string {
  return [
    'PLP product price does not match Salesforce B2B price.',
    `IFLS: ${product.ifls}`,
    `Store: ${storeCode}`,
    `Storefront price: ${product.price} (${product.rawPrice})`,
    `Salesforce price: ${salesforcePrice}`,
  ].join('\n');
}

function requireCapturedProduct(product: PlpProductSnapshot | undefined): PlpProductSnapshot {
  if (!product) throw new Error('PLP product was not captured before Salesforce price verification.');
  return product;
}
