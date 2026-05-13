import { createSalesforceRestApiContextFromEnv } from './salesforce-soap-auth.util';

type SalesforceQueryResponse = {
  records?: Array<Record<string, unknown>>;
  totalSize?: number;
};

export type StoreProductPriceInput = {
  productIfls: string;
  storeCode: string;
};

export type StoreProductPriceResult = {
  price: number;
  query: string;
  record: Record<string, unknown>;
};

// Queries Salesforce for the B2B/store-specific product price used as PLP oracle.
export async function getSalesforceB2BPriceForStoreProduct(
  input: StoreProductPriceInput
): Promise<StoreProductPriceResult> {
  const queryTemplate = requiredEnv(
    'SF_B2B_PRICE_SOQL_TEMPLATE',
    [
      'Missing SF_B2B_PRICE_SOQL_TEMPLATE.',
      'Example:',
      "SELECT UnitPrice FROM PricebookEntry WHERE Product2.ProductCode = '{PRODUCT_IFLS}' AND Pricebook2.Store_Code__c = '{STORE_CODE}' LIMIT 1",
    ].join(' ')
  );
  const priceFieldPath = process.env.SF_B2B_PRICE_FIELD?.trim() || 'UnitPrice';
  const query = buildStoreProductPriceQuery(queryTemplate, input);
  const { api, apiVersion } = await createSalesforceRestApiContextFromEnv();

  try {
    const response = await api.get(`/services/data/v${apiVersion}/query`, {
      params: { q: query },
    });
    const responseText = await response.text();

    if (!response.ok()) {
      throw new Error(`Salesforce price query failed (${response.status()}): ${responseText}`);
    }

    const payload = JSON.parse(responseText) as SalesforceQueryResponse;
    const record = payload.records?.[0];
    if (!record) {
      throw new Error(`Salesforce price query returned no records. Query: ${query}`);
    }

    const rawPrice = readRecordPath(record, priceFieldPath);
    const price = parsePrice(rawPrice);
    if (!Number.isFinite(price)) {
      throw new Error(
        `Salesforce price field "${priceFieldPath}" was not numeric. Value: ${String(rawPrice)}. Query: ${query}`
      );
    }

    return { price, query, record };
  } finally {
    await api.dispose();
  }
}

export function buildStoreProductPriceQuery(template: string, input: StoreProductPriceInput): string {
  return template
    .replaceAll('{PRODUCT_IFLS}', escapeSoqlString(input.productIfls))
    .replaceAll('{STORE_CODE}', escapeSoqlString(input.storeCode));
}

export function parsePrice(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return Number.NaN;
  if (value.trim().length === 0) return Number.NaN;

  const normalized = value
    .replace(/\s/g, '')
    .replace(/[^\d,.-]/g, '')
    .replace(',', '.')
    .trim();

  return Number(normalized);
}

function readRecordPath(record: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((value, segment) => {
    if (!value || typeof value !== 'object') return undefined;
    return (value as Record<string, unknown>)[segment];
  }, record);
}

function escapeSoqlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function requiredEnv(name: string, message: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(message);
  return value;
}
