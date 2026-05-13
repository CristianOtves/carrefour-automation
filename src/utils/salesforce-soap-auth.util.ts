import { expect, request, type APIRequestContext, type Page } from '@playwright/test';

export type SoapLoginResult = {
  sessionId: string;
  serverUrl: string;
  userId: string;
  apiVersion: string;
};

export type SalesforceRestApiContext = {
  api: APIRequestContext;
  instanceOrigin: string;
  apiVersion: string;
};

type SoapEnv = {
  soapLoginBaseUrl: string;
  homeUrl: string;
  username: string;
  passwordWithToken: string;
  apiVersion: string;
};
// Creates a frontdoor URL by logging in via SOAP and preserving the configured SF_HOME_URL path.
export async function createSoapFrontdoorUrlFromEnv(): Promise<string> {
  const env = readSoapEnv();
  const { sessionId, serverUrl } = await soapLogin({
    soapLoginBaseUrl: env.soapLoginBaseUrl,
    username: env.username,
    passwordWithToken: env.passwordWithToken,
    apiVersion: env.apiVersion,
  });

  return buildFrontdoorUrl({
    sessionId,
    serverUrl,
    homeUrl: env.homeUrl,
  });
}

// Creates an authenticated Salesforce REST API context from the shared SOAP env credentials.
export async function createSalesforceRestApiContextFromEnv(): Promise<SalesforceRestApiContext> {
  const env = readSoapEnv();
  const { sessionId, serverUrl, apiVersion } = await soapLogin({
    soapLoginBaseUrl: env.soapLoginBaseUrl,
    username: env.username,
    passwordWithToken: env.passwordWithToken,
    apiVersion: env.apiVersion,
  });
  const instanceOrigin = new URL(serverUrl).origin;
  const api = await request.newContext({
    baseURL: instanceOrigin,
    extraHTTPHeaders: {
      Authorization: `Bearer ${sessionId}`,
    },
  });

  return { api, instanceOrigin, apiVersion };
}
// Navigates through SOAP frontdoor and waits until Lightning shell is reached.
export async function loginToSalesforceViaSoapFrontdoor(page: Page): Promise<SoapLoginResult> {
  const env = readSoapEnv();
  const loginResult = await soapLogin({
    soapLoginBaseUrl: env.soapLoginBaseUrl,
    username: env.username,
    passwordWithToken: env.passwordWithToken,
    apiVersion: env.apiVersion,
  });
  const frontdoorUrl = buildFrontdoorUrl({
    sessionId: loginResult.sessionId,
    serverUrl: loginResult.serverUrl,
    homeUrl: env.homeUrl,
  });

  await page.goto(frontdoorUrl, { waitUntil: 'domcontentloaded' });

  await expect
    .poll(() => isSalesforceLightningPath(page.url()), {
      timeout: 60000,
      intervals: [1000, 2000, 3000],
      message: 'Waiting for Salesforce Lightning URL after SOAP frontdoor login',
    })
    .toBeTruthy();

  return loginResult;
}

export async function ensureSalesforceUserLanguage(
  loginResult: SoapLoginResult,
  languageLocaleKey = 'en_US'
): Promise<boolean> {
  const instanceOrigin = new URL(loginResult.serverUrl).origin;
  const userPath = `/services/data/v${loginResult.apiVersion}/sobjects/User/${loginResult.userId}`;
  const api = await request.newContext({
    baseURL: instanceOrigin,
    extraHTTPHeaders: {
      Authorization: `Bearer ${loginResult.sessionId}`,
    },
  });

  try {
    const currentUser = await api.get(`${userPath}?fields=LanguageLocaleKey`);
    if (!currentUser.ok()) {
      throw new Error(`Read User language failed (${currentUser.status()}): ${await currentUser.text()}`);
    }

    const currentLanguage = (await currentUser.json()) as { LanguageLocaleKey?: string };
    if (currentLanguage.LanguageLocaleKey === languageLocaleKey) return false;

    const update = await api.patch(userPath, {
      data: { LanguageLocaleKey: languageLocaleKey },
    });
    if (!update.ok()) {
      throw new Error(`Update User language failed (${update.status()}): ${await update.text()}`);
    }

    return true;
  } finally {
    await api.dispose();
  }
}

function isSalesforceLightningPath(url: string): boolean {
  try {
    return /\/lightning\//i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}
// Reads and validates SOAP/auth environment needed for API login.
function readSoapEnv(): SoapEnv {
  const soapLoginBaseUrl = firstDefined(process.env.SF_SOAP_LOGIN_URL, process.env.SF_LOGIN_URL);
  const homeUrl = normalizeEnvValue(process.env.SF_HOME_URL);
  const username = normalizeEnvValue(process.env.SF_USERNAME);
  const password = normalizeEnvValue(process.env.SF_PASSWORD);
  const securityToken = normalizeEnvValue(process.env.SF_SECURITY_TOKEN);
  const passwordWithTokenFromEnv = normalizeEnvValue(process.env.SF_PASSWORD_WITH_TOKEN);
  const apiVersion = normalizeEnvValue(process.env.SF_SOAP_API_VERSION) ?? '64.0';

  if (!soapLoginBaseUrl || !homeUrl || !username) {
    throw new Error(
      'Missing Salesforce SOAP auth env vars. Required: SF_SOAP_LOGIN_URL (or SF_LOGIN_URL), SF_HOME_URL, SF_USERNAME.'
    );
  }

  const passwordWithToken = buildPasswordWithToken(password, securityToken, passwordWithTokenFromEnv);

  return {
    soapLoginBaseUrl,
    homeUrl,
    username,
    passwordWithToken,
    apiVersion,
  };
}
// Executes Partner SOAP login and returns session context required by frontdoor.
async function soapLogin(params: {
  soapLoginBaseUrl: string;
  username: string;
  passwordWithToken: string;
  apiVersion: string;
}): Promise<SoapLoginResult> {
  const endpoint = `${trimTrailingSlash(params.soapLoginBaseUrl)}/services/Soap/u/${params.apiVersion}`;
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="urn:partner.soap.sforce.com">
  <soapenv:Header/>
  <soapenv:Body>
    <urn:login>
      <urn:username>${escapeXml(params.username)}</urn:username>
      <urn:password>${escapeXml(params.passwordWithToken)}</urn:password>
    </urn:login>
  </soapenv:Body>
</soapenv:Envelope>`;

  const api = await request.newContext();
  const response = await api.post(endpoint, {
    data: body,
    headers: {
      'Content-Type': 'text/xml; charset=UTF-8',
      SOAPAction: 'login',
    },
  });

  const rawXml = await response.text();
  if (!response.ok()) {
    const fault = extractFault(rawXml);
    if (/INVALID_LOGIN/i.test(fault)) {
      throw new Error(
        `SOAP INVALID_LOGIN for user "${params.username}". ` +
          `Check SF_PASSWORD_WITH_TOKEN (or SF_PASSWORD + SF_SECURITY_TOKEN), ` +
          `sandbox username, and whether the user is locked.`
      );
    }
    throw new Error(`SOAP login failed (${response.status()}): ${fault}`);
  }

  const sessionId = extractXmlTag(rawXml, 'sessionId');
  const serverUrl = extractXmlTag(rawXml, 'serverUrl');
  const userId = extractXmlTag(rawXml, 'userId');

  if (!sessionId || !serverUrl || !userId) {
    throw new Error(`SOAP login response missing sessionId/serverUrl/userId. Raw response: ${rawXml}`);
  }

  return { sessionId, serverUrl, userId, apiVersion: params.apiVersion };
}
// Builds frontdoor URL against the instance returned by SOAP login.
function buildFrontdoorUrl(params: { sessionId: string; serverUrl: string; homeUrl: string }): string {
  const instanceOrigin = new URL(params.serverUrl).origin;
  const homePath = getPathAndSearch(params.homeUrl);
  return `${instanceOrigin}/secur/frontdoor.jsp?sid=${encodeURIComponent(params.sessionId)}&retURL=${encodeURIComponent(homePath)}`;
}
// Keeps only path+query for retURL so frontdoor redirects into expected app route.
function getPathAndSearch(url: string): string {
  const parsed = new URL(url);
  const path = parsed.pathname || '/lightning/page/home';
  const search = parsed.search || '';
  return `${path}${search}`;
}
// Extracts first value for a SOAP/XML tag, namespace-agnostic.
function extractXmlTag(xml: string, tagName: string): string | null {
  const pattern = new RegExp(`<(?:\\w+:)?${tagName}>([\\s\\S]*?)<\\/(?:\\w+:)?${tagName}>`, 'i');
  const match = xml.match(pattern);
  return match?.[1]?.trim() ?? null;
}
// Reads SOAP faultstring when present, otherwise returns a short raw XML preview.
function extractFault(xml: string): string {
  const faultString = extractXmlTag(xml, 'faultstring');
  if (faultString) return faultString;
  return xml.slice(0, 400);
}
// Normalizes base URLs to avoid double slashes in endpoint construction.
function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}
// Escapes user-controlled values inserted into SOAP XML payloads.
function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}
// Returns the first non-empty env value after trimming.
function firstDefined(...values: Array<string | undefined>): string | undefined {
  return values.map(normalizeEnvValue).find((value) => Boolean(value));
}
// Trims env vars and maps blank strings to undefined.
function normalizeEnvValue(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
// Supports either combined password+token env var or split password/token vars.
function buildPasswordWithToken(
  password: string | undefined,
  securityToken: string | undefined,
  passwordWithTokenFromEnv: string | undefined
): string {
  if (passwordWithTokenFromEnv) return passwordWithTokenFromEnv;
  if (!password || !securityToken) {
    throw new Error(
      'Missing Salesforce SOAP credentials. Set either SF_PASSWORD_WITH_TOKEN, or set both SF_PASSWORD and SF_SECURITY_TOKEN.'
    );
  }

  return `${password}${securityToken}`;
}
