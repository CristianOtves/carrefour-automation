import { expect, request, type Page } from '@playwright/test';

type SoapLoginResult = {
  sessionId: string;
  serverUrl: string;
};

type SoapEnv = {
  soapLoginBaseUrl: string;
  homeUrl: string;
  username: string;
  passwordWithToken: string;
  apiVersion: string;
};
// Builds or transforms data for create soap frontdoor url from env.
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
// Handles login to salesforce via soap frontdoor for the current workflow.
export async function loginToSalesforceViaSoapFrontdoor(page: Page): Promise<void> {
  const frontdoorUrl = await createSoapFrontdoorUrlFromEnv();
  await page.goto(frontdoorUrl, { waitUntil: 'domcontentloaded' });

  await expect
    .poll(() => /lightning/i.test(page.url()), {
      timeout: 60000,
      intervals: [1000, 2000, 3000],
      message: 'Waiting for Salesforce Lightning URL after SOAP frontdoor login',
    })
    .toBeTruthy();
}
// Retrieves read soap env from the current context.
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
// Handles soap login for the current workflow.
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
    throw new Error(`SOAP login failed (${response.status()}): ${extractFault(rawXml)}`);
  }

  const sessionId = extractXmlTag(rawXml, 'sessionId');
  const serverUrl = extractXmlTag(rawXml, 'serverUrl');

  if (!sessionId || !serverUrl) {
    throw new Error(`SOAP login response missing sessionId/serverUrl. Raw response: ${rawXml}`);
  }

  return { sessionId, serverUrl };
}
// Builds or transforms data for build frontdoor url.
function buildFrontdoorUrl(params: { sessionId: string; serverUrl: string; homeUrl: string }): string {
  const instanceOrigin = new URL(params.serverUrl).origin;
  const homePath = getPathAndSearch(params.homeUrl);
  return `${instanceOrigin}/secur/frontdoor.jsp?sid=${encodeURIComponent(params.sessionId)}&retURL=${encodeURIComponent(homePath)}`;
}
// Retrieves get path and search from the current context.
function getPathAndSearch(url: string): string {
  const parsed = new URL(url);
  const path = parsed.pathname || '/lightning/page/home';
  const search = parsed.search || '';
  return `${path}${search}`;
}
// Retrieves extract xml tag from the current context.
function extractXmlTag(xml: string, tagName: string): string | null {
  const pattern = new RegExp(`<(?:\\w+:)?${tagName}>([\\s\\S]*?)<\\/(?:\\w+:)?${tagName}>`, 'i');
  const match = xml.match(pattern);
  return match?.[1]?.trim() ?? null;
}
// Retrieves extract fault from the current context.
function extractFault(xml: string): string {
  const faultString = extractXmlTag(xml, 'faultstring');
  if (faultString) return faultString;
  return xml.slice(0, 400);
}
// Builds or transforms data for trim trailing slash.
function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}
// Builds or transforms data for escape xml.
function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}
// Handles first defined for the current workflow.
function firstDefined(...values: Array<string | undefined>): string | undefined {
  return values.map(normalizeEnvValue).find((value) => Boolean(value));
}
// Builds or transforms data for normalize env value.
function normalizeEnvValue(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
// Builds or transforms data for build password with token.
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

