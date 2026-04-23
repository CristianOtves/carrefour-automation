import axios from 'axios';

type GraphTokenResponse = {
  access_token: string;
};

type GraphMessage = {
  id: string;
  subject?: string;
  receivedDateTime?: string;
  body?: {
    contentType?: 'text' | 'html';
    content?: string;
  };
};

type WaitForResetEmailOptions = {
  timeoutMs?: number;
  pollIntervalMs?: number;
  subjectKeyword?: string;
  linkPattern?: RegExp;
  receivedAfter?: Date;
};

type GraphEnv = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  mailboxUserId: string;
};

const DEFAULT_TIMEOUT_MS = 180000;
const DEFAULT_POLL_INTERVAL_MS = 5000;
const DEFAULT_SUBJECT_KEYWORD = 'reset';

// Polls mailbox via Microsoft Graph and returns the latest Salesforce reset URL.
export async function waitForSalesforceResetLinkFromGraph(options: WaitForResetEmailOptions = {}): Promise<string> {
  const env = readGraphEnv();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const subjectKeyword = options.subjectKeyword ?? DEFAULT_SUBJECT_KEYWORD;
  const linkPattern = options.linkPattern ?? readResetLinkPatternFromEnv();
  const receivedAfter = options.receivedAfter ?? new Date(Date.now() - 5 * 60 * 1000);
  const expiresAt = Date.now() + timeoutMs;

  while (Date.now() < expiresAt) {
    const token = await getGraphAccessToken(env);
    const messages = await fetchRecentMessages(env, token, subjectKeyword, 10);
    const candidate = findResetLinkFromMessages(messages, linkPattern, receivedAfter);
    if (candidate) return candidate;
    await delay(pollIntervalMs);
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for Salesforce reset email with subject containing "${subjectKeyword}".`
  );
}

// Reads required Graph/OAuth environment configuration.
function readGraphEnv(): GraphEnv {
  const tenantId = requiredEnv('MAIL_GRAPH_TENANT_ID');
  const clientId = requiredEnv('MAIL_GRAPH_CLIENT_ID');
  const clientSecret = requiredEnv('MAIL_GRAPH_CLIENT_SECRET');
  const mailboxUserId = requiredEnv('MAIL_GRAPH_MAILBOX_USER_ID');

  return { tenantId, clientId, clientSecret, mailboxUserId };
}

// Requests an app-only Microsoft Graph access token.
async function getGraphAccessToken(env: GraphEnv): Promise<string> {
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(env.tenantId)}/oauth2/v2.0/token`;
  const payload = new URLSearchParams();
  payload.set('client_id', env.clientId);
  payload.set('scope', 'https://graph.microsoft.com/.default');
  payload.set('client_secret', env.clientSecret);
  payload.set('grant_type', 'client_credentials');

  const { data } = await axios.post<GraphTokenResponse>(tokenUrl, payload.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 30000,
  });

  if (!data?.access_token) {
    throw new Error('Graph token response missing access_token.');
  }
  return data.access_token;
}

// Retrieves recent mailbox messages filtered by subject keyword.
async function fetchRecentMessages(
  env: GraphEnv,
  accessToken: string,
  subjectKeyword: string,
  top: number
): Promise<GraphMessage[]> {
  const graphBaseUrl = 'https://graph.microsoft.com/v1.0';
  const filter = buildContainsFilter(subjectKeyword);
  const select = '$select=id,subject,receivedDateTime,body';
  const orderBy = '$orderby=receivedDateTime desc';
  const query = `${select}&${orderBy}&$top=${top}&$filter=${encodeURIComponent(filter)}`;
  const endpoint = `${graphBaseUrl}/users/${encodeURIComponent(env.mailboxUserId)}/messages?${query}`;

  const { data } = await axios.get<{ value?: GraphMessage[] }>(endpoint, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Prefer: 'outlook.body-content-type="text"',
    },
    timeout: 30000,
  });

  return Array.isArray(data?.value) ? data.value : [];
}

// Builds safe OData contains(subject,...) filter.
function buildContainsFilter(keyword: string): string {
  const escapedKeyword = keyword.replace(/'/g, "''");
  return `contains(subject,'${escapedKeyword}')`;
}

// Finds the first matching reset link from recent messages after cutoff time.
function findResetLinkFromMessages(messages: GraphMessage[], linkPattern: RegExp, receivedAfter: Date): string | null {
  for (const message of messages) {
    const received = parseDate(message.receivedDateTime);
    if (!received || received < receivedAfter) continue;

    const bodyText = message.body?.content ?? '';
    const matchedUrl = extractFirstUrl(bodyText, linkPattern);
    if (matchedUrl) return matchedUrl;
  }
  return null;
}

// Extracts and sanitizes URLs from email content, returning the first matching link.
function extractFirstUrl(content: string, linkPattern: RegExp): string | null {
  const urls = content.match(/https?:\/\/[^\s"'<>()]+/g) ?? [];
  for (const raw of urls) {
    const sanitized = decodeHtmlEntities(raw).replace(/[)>.,;]+$/g, '');
    if (linkPattern.test(sanitized)) return sanitized;
  }
  return null;
}

// Reads optional reset link regex from env or falls back to Salesforce domains.
function readResetLinkPatternFromEnv(): RegExp {
  const fromEnv = process.env.SF_RESET_LINK_REGEX?.trim();
  if (!fromEnv) {
    return /salesforce\.com|force\.com|my\.site\.com/i;
  }
  return new RegExp(fromEnv, 'i');
}

// Parses ISO date safely and returns null for invalid inputs.
function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// Decodes common HTML entities found in email bodies.
function decodeHtmlEntities(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
}

// Reads required environment variable and throws clear error when missing.
function requiredEnv(key: string): string {
  const value = process.env[key]?.trim();
  if (!value) {
    throw new Error(`Missing required env var: ${key}`);
  }
  return value;
}

// Waits between polling attempts.
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
