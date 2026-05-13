import axios from 'axios';
import { ImapFlow } from 'imapflow';
import { warnOnFailure } from './soft-failure.util';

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
  recipientEmail?: string;
};

type ImapEnv = {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  mailboxes: string[];
};

type ImapPollDiagnostics = {
  foldersTried: string[];
  folderErrors: string[];
  recentSubjects: string[];
  matchedMessagesWithoutResetLink: string[];
  candidateUrlsInMatchedMessages: string[];
  transientErrors: string[];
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
    const candidate = findResetLinkFromMessages(
      messages,
      linkPattern,
      receivedAfter,
      subjectKeyword,
      options.recipientEmail
    );
    if (candidate) return candidate;
    await delay(pollIntervalMs);
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for Salesforce reset email with subject containing "${subjectKeyword}".`
  );
}

// Polls mailbox via IMAP (for Gmail app-password flow) and returns the latest Salesforce reset URL.
export async function waitForSalesforceResetLinkFromImap(options: WaitForResetEmailOptions = {}): Promise<string> {
  const env = readImapEnv();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const subjectKeyword = options.subjectKeyword ?? DEFAULT_SUBJECT_KEYWORD;
  const linkPattern = options.linkPattern ?? readResetLinkPatternFromEnv();
  const receivedAfter = options.receivedAfter ?? new Date(Date.now() - 5 * 60 * 1000);
  const expiresAt = Date.now() + timeoutMs;
  const diagnostics: ImapPollDiagnostics = {
    foldersTried: [],
    folderErrors: [],
    recentSubjects: [],
    matchedMessagesWithoutResetLink: [],
    candidateUrlsInMatchedMessages: [],
    transientErrors: [],
  };

  while (Date.now() < expiresAt) {
    try {
      const candidate = await fetchResetLinkFromImapOnce(
        env,
        subjectKeyword,
        linkPattern,
        receivedAfter,
        diagnostics,
        options.recipientEmail
      );
      if (candidate) return candidate;
    } catch (error) {
      if (!isTransientImapError(error)) throw error;
      addUnique(diagnostics.transientErrors, formatImapError(error), 20);
    }
    await delay(pollIntervalMs);
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for Salesforce reset email via IMAP with subject containing "${subjectKeyword}". ` +
      `Folders tried: ${formatDiagnosticsList(diagnostics.foldersTried)}. ` +
      `Recent subjects seen: ${formatDiagnosticsList(diagnostics.recentSubjects)}. ` +
      `Matched messages without reset link: ${formatDiagnosticsList(diagnostics.matchedMessagesWithoutResetLink)}. ` +
      `Candidate URLs in matched messages: ${formatDiagnosticsList(diagnostics.candidateUrlsInMatchedMessages)}. ` +
      `Transient IMAP errors: ${formatDiagnosticsList(diagnostics.transientErrors)}. ` +
      `Folder errors: ${formatDiagnosticsList(diagnostics.folderErrors)}.`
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

// Reads required IMAP configuration.
function readImapEnv(): ImapEnv {
  const host = process.env.MAIL_IMAP_HOST?.trim() || 'imap.gmail.com';
  const port = Number(process.env.MAIL_IMAP_PORT?.trim() || '993');
  const secureFromEnv = process.env.MAIL_IMAP_SECURE?.trim();
  const secure = secureFromEnv ? /^true$/i.test(secureFromEnv) : port === 993;
  const username = requiredEnv('MAIL_IMAP_USERNAME');
  const password = requiredEnv('MAIL_IMAP_PASSWORD');
  const mailboxes = readImapMailboxes();

  return { host, port, secure, username, password, mailboxes };
}

// Reads one or more IMAP folders to poll. Gmail reset emails may be archived by filters.
function readImapMailboxes(): string[] {
  const fromList = process.env.MAIL_IMAP_MAILBOXES?.trim();
  if (fromList) {
    return fromList
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  const singleMailbox = process.env.MAIL_IMAP_MAILBOX?.trim();
  return singleMailbox ? [singleMailbox] : ['INBOX'];
}

// Retrieves latest reset link candidate from IMAP mailbox.
async function fetchResetLinkFromImapOnce(
  env: ImapEnv,
  subjectKeyword: string,
  linkPattern: RegExp,
  receivedAfter: Date,
  diagnostics: ImapPollDiagnostics,
  recipientEmail?: string
): Promise<string | null> {
  const client = new ImapFlow({
    host: env.host,
    port: env.port,
    secure: env.secure,
    auth: {
      user: env.username,
      pass: env.password,
    },
    logger: false,
  });

  try {
    await client.connect();
    const keyword = normalizeForSearch(subjectKeyword);
    let latestMatch: { received: Date; url: string } | null = null;
    const mailboxes = await resolveImapMailboxes(client, env.mailboxes);
    for (const mailbox of mailboxes) {
      addUnique(diagnostics.foldersTried, mailbox, 30);

      try {
        await client.mailboxOpen(mailbox);
      } catch (error) {
        addUnique(diagnostics.folderErrors, `${mailbox}: ${formatImapError(error)}`, 20);
        continue;
      }

      const lock = await client.getMailboxLock(mailbox);
      try {
        for await (const message of client.fetch({ since: receivedAfter }, { uid: true, envelope: true, source: true })) {
          const subject = message.envelope?.subject ?? '';
          const messageDate = message.envelope?.date ?? null;
          if (!messageDate || messageDate < receivedAfter) continue;

          const rawSource = message.source?.toString('utf8') ?? '';
          const searchableSource = expandEncodedEmailContent(rawSource);
          addUnique(diagnostics.recentSubjects, `${mailbox}: ${subject}`, 20);
          if (!isExpectedResetMessage(subject, searchableSource, keyword, recipientEmail)) continue;

          const matchedUrl = extractFirstUrl(searchableSource, linkPattern);
          if (!matchedUrl) {
            addUnique(diagnostics.matchedMessagesWithoutResetLink, `${mailbox}: ${subject}`, 20);
            for (const url of summarizeCandidateUrls(searchableSource, linkPattern)) {
              addUnique(diagnostics.candidateUrlsInMatchedMessages, url, 30);
            }
            continue;
          }

          if (!latestMatch || messageDate > latestMatch.received) {
            latestMatch = { received: messageDate, url: matchedUrl };
          }
        }
      } finally {
        lock.release();
      }
    }

    return latestMatch?.url ?? null;
  } finally {
    await warnOnFailure('IMAP logout failed after reset-link polling attempt', () => client.logout());
  }
}

// Uses IMAP folder metadata plus common Gmail aliases so archived or Spam/Junk delivery is still found.
async function resolveImapMailboxes(client: ImapFlow, configuredMailboxes: string[]): Promise<string[]> {
  const commonSpamFolders = ['[Gmail]/Spam', '[Google Mail]/Spam', 'Spam', 'Junk', 'Courrier indésirable'];
  const commonAllMailFolders = ['[Gmail]/All Mail', '[Google Mail]/All Mail', 'All Mail', 'Tous les messages'];
  const discovered: string[] = [];

  const listedMailboxes = await client.list().catch(() => []);
  for (const entry of listedMailboxes as Array<{ path?: string; specialUse?: string; flags?: Set<string> | string[] }>) {
    const path = entry.path;
    if (!path) continue;

    const specialUse = entry.specialUse ?? '';
    const flags = Array.isArray(entry.flags) ? entry.flags.join(' ') : Array.from(entry.flags ?? []).join(' ');
    const searchable = normalizeForSearch(`${path} ${specialUse} ${flags}`);
    if (
      searchable.includes('spam') ||
      searchable.includes('junk') ||
      searchable.includes('\\junk') ||
      searchable.includes('\\all') ||
      searchable.includes('all mail') ||
      searchable.includes('tous les messages')
    ) {
      discovered.push(path);
    }
  }

  return uniqueStrings([...configuredMailboxes, ...discovered, ...commonAllMailFolders, ...commonSpamFolders]);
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
function findResetLinkFromMessages(
  messages: GraphMessage[],
  linkPattern: RegExp,
  receivedAfter: Date,
  subjectKeyword: string,
  recipientEmail?: string
): string | null {
  for (const message of messages) {
    const received = parseDate(message.receivedDateTime);
    if (!received || received < receivedAfter) continue;

    const bodyText = message.body?.content ?? '';
    const subject = message.subject ?? '';
    const searchableBody = expandEncodedEmailContent(bodyText);
    if (!isExpectedResetMessage(subject, searchableBody, normalizeForSearch(subjectKeyword), recipientEmail)) continue;

    const matchedUrl = extractFirstUrl(searchableBody, linkPattern);
    if (matchedUrl) return matchedUrl;
  }
  return null;
}

// Extracts and sanitizes URLs from email content, returning the first matching link.
function extractFirstUrl(content: string, linkPattern: RegExp): string | null {
  const resetAnchorUrl = extractResetAnchorUrl(content, linkPattern);
  if (resetAnchorUrl) return resetAnchorUrl;

  const nearbyResetUrl = extractUrlNearResetText(content, linkPattern);
  if (nearbyResetUrl) return nearbyResetUrl;

  const anchorUrl = pickBestResetUrl(extractAnchorUrls(content), linkPattern);
  if (anchorUrl) return anchorUrl;

  const urls = extractUrls(content);
  return pickBestResetUrl(urls, linkPattern);
}

// Prefer the CTA href when the email exposes a reset-password link with localized text.
function extractResetAnchorUrl(content: string, linkPattern: RegExp): string | null {
  const anchorPattern =
    /<a\b[^>]*\bhref=(?:(["'])(?<quotedHref>.*?)\1|(?<plainHref>[^\s>]+))[^>]*>(?<text>[\s\S]*?)<\/a>/gi;
  for (const match of content.matchAll(anchorPattern)) {
    const href = match.groups?.quotedHref ?? match.groups?.plainHref;
    const anchorHtml = match[0];
    const text = `${stripHtml(match.groups?.text ?? '')} ${extractAccessibleAttributeText(anchorHtml)}`;
    if (!href || !isLikelyResetPasswordText(text)) continue;

    const sanitized = sanitizeUrl(href);
    if (linkPattern.test(sanitized) && isCandidateNavigationUrl(sanitized)) return sanitized;
  }

  return null;
}

function extractUrlNearResetText(content: string, linkPattern: RegExp): string | null {
  const normalizedContent = content.replace(/\s+/g, ' ');
  const resetTextMatch = normalizedContent.match(/r(?:e|é|&eacute;)initialiser.{0,80}mot de passe|reset.{0,80}password|change.{0,80}password/i);
  if (resetTextMatch?.index == null) return null;

  const start = Math.max(0, resetTextMatch.index - 2000);
  const end = Math.min(normalizedContent.length, resetTextMatch.index + resetTextMatch[0].length + 2000);
  const nearbyContent = normalizedContent.slice(start, end);
  const candidates = extractUrls(nearbyContent)
    .map((url) => sanitizeUrl(url))
    .filter((url) => linkPattern.test(url) && isCandidateNavigationUrl(url));

  return candidates.find((url) => isLikelyResetPasswordLink(url)) ?? candidates[0] ?? null;
}

function extractAccessibleAttributeText(html: string): string {
  const values: string[] = [];
  const attrPattern = /\b(?:alt|title|aria-label)=("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (const match of html.matchAll(attrPattern)) {
    values.push(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return values.join(' ');
}

function extractAnchorUrls(content: string): string[] {
  const hrefs: string[] = [];
  const anchorPattern = /<a\b[^>]*\bhref=(?:(["'])(?<quotedHref>.*?)\1|(?<plainHref>[^\s>]+))/gi;
  for (const match of content.matchAll(anchorPattern)) {
    const href = match.groups?.quotedHref ?? match.groups?.plainHref;
    if (href) hrefs.push(href);
  }
  return hrefs;
}

function extractUrls(content: string): string[] {
  return content.match(/https?:\/\/[^\s"'<>()]+/g) ?? [];
}

function sanitizeUrl(value: string): string {
  return decodeHtmlEntities(value)
    .replace(/=\r?\n/g, '')
    .replace(/\s+/g, '')
    .replace(/[)>.,;]+$/g, '');
}

function pickBestResetUrl(values: string[], linkPattern: RegExp): string | null {
  const candidates = values
    .map((url) => sanitizeUrl(url))
    .filter((url) => linkPattern.test(url) && isCandidateNavigationUrl(url))
    .map((url) => ({ url, score: scoreResetUrl(url) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  return candidates[0]?.url ?? null;
}

function scoreResetUrl(url: string): number {
  const normalized = normalizeForSearch(url);
  if (isStaticAssetUrl(url) || isGenericLoginUrl(url)) return 0;
  if (/help\.salesforce\.com|unsubscribe|privacy|preference|view(?:in)?browser|emailprivacy/i.test(url)) return 0;

  let score = 1;
  if (isLikelyResetPasswordLink(url)) score += 10;
  if (normalized.includes('reset') || normalized.includes('password') || normalized.includes('motdepasse')) score += 8;
  if (normalized.includes('frontdoor.jsp') || normalized.includes('/secur/')) score += 6;
  if (/salesforce\.com|force\.com|my\.site\.com|site\.com/i.test(url)) score += 2;
  return score;
}

function summarizeCandidateUrls(content: string, linkPattern: RegExp): string[] {
  return uniqueStrings([...extractAnchorUrls(content), ...extractUrls(content)])
    .map((url) => sanitizeUrl(url))
    .filter((url) => linkPattern.test(url) && isCandidateNavigationUrl(url))
    .map((url) => redactUrlForDiagnostics(url))
    .slice(0, 12);
}

function redactUrlForDiagnostics(value: string): string {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}${url.search ? '?...' : ''}`;
  } catch {
    return value.slice(0, 160);
  }
}

function isLikelyResetPasswordText(value: string): boolean {
  return /r(?:e|é|&eacute;)initialiser.*mot de passe|reset.*password|change.*password/i.test(value);
}

function stripHtml(value: string): string {
  return decodeHtmlEntities(value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

function expandEncodedEmailContent(content: string): string {
  const variants = [content, decodeQuotedPrintable(content), ...decodeMimeTransferEncodedParts(content)];
  return uniqueStrings(variants).join('\n');
}

function decodeMimeTransferEncodedParts(content: string): string[] {
  const decoded: string[] = [];
  const partPattern =
    /Content-Transfer-Encoding:\s*(?<encoding>base64|quoted-printable)[^\r\n]*(?:\r?\n(?!\r?\n)[^\r\n]*)*\r?\n\r?\n(?<body>[\s\S]*?)(?=\r?\n--[^\r\n]+|\r?\nContent-Type:|$)/gi;

  for (const match of content.matchAll(partPattern)) {
    const encoding = match.groups?.encoding?.toLowerCase();
    const body = match.groups?.body ?? '';
    if (encoding === 'quoted-printable') {
      decoded.push(decodeQuotedPrintable(body));
    } else if (encoding === 'base64') {
      const normalized = body.replace(/[^A-Za-z0-9+/=]/g, '');
      if (normalized) {
        decoded.push(Buffer.from(normalized, 'base64').toString('utf8'));
      }
    }
  }

  return decoded;
}

function decodeQuotedPrintable(value: string): string {
  const bytes: number[] = [];
  const compact = value.replace(/=\r?\n/g, '');

  for (let index = 0; index < compact.length; index++) {
    const char = compact[index];
    const hex = compact.slice(index + 1, index + 3);
    if (char === '=' && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(Number.parseInt(hex, 16));
      index += 2;
    } else {
      bytes.push(compact.charCodeAt(index));
    }
  }

  return Buffer.from(bytes).toString('utf8');
}

function isExpectedResetMessage(
  subject: string,
  content: string,
  normalizedSubjectKeyword: string,
  recipientEmail?: string
): boolean {
  const normalizedSubject = normalizeForSearch(subject);
  const normalizedContent = normalizeForSearch(content);
  const subjectMatches = normalizedSubject.includes(normalizedSubjectKeyword);
  const recipientMatches = !recipientEmail || normalizedContent.includes(normalizeForSearch(recipientEmail));
  const resetContentMatches =
    normalizedContent.includes('reinitialiser mon mot de passe') ||
    normalizedContent.includes('reset password') ||
    normalizedContent.includes('change password');

  return subjectMatches || (recipientMatches && resetContentMatches);
}

function normalizeForSearch(value: string): string {
  return decodeHtmlEntities(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function addUnique(values: string[], value: string, limit: number): void {
  if (!value || values.includes(value)) return;
  values.push(value);
  if (values.length > limit) values.shift();
}

function formatDiagnosticsList(values: string[]): string {
  return values.length > 0 ? values.join(' | ') : 'none';
}

function formatImapError(error: unknown): string {
  if (error instanceof AggregateError) {
    const nested = Array.from(error.errors ?? []);
    if (nested.length === 0) return error.message || 'AggregateError';
    return nested.map((entry) => (entry instanceof Error ? entry.message : String(entry))).join(' | ');
  }

  return error instanceof Error ? error.message : String(error);
}

function isTransientImapError(error: unknown): boolean {
  const message = formatImapError(error);
  return /ECONNRESET|Unexpected close|ETIMEDOUT|socket hang up|EAI_AGAIN|ECONNREFUSED|ENETUNREACH/i.test(message);
}

// Reads optional reset link regex from env or falls back to Salesforce domains.
function readResetLinkPatternFromEnv(): RegExp {
  const fromEnv = process.env.SF_RESET_LINK_REGEX?.trim();
  if (!fromEnv) {
    return /salesforce\.com|force\.com|my\.site\.com|site\.com/i;
  }
  return new RegExp(fromEnv, 'i');
}

function isLikelyResetPasswordLink(url: string): boolean {
  return (
    /reset.*password|forgotpassword|passwordedit|changepassword|frontdoor\.jsp|_ui\/system\/security\/passwordedit|\/secur\//i.test(url) ||
    isTokenizedFrontLoginUrl(url)
  );
}

function isGenericLoginUrl(url: string): boolean {
  if (isTokenizedFrontLoginUrl(url)) return false;
  return /\/login(?:\?|$)|\/ecommercevforcesite\/login|\/promocash\/login/i.test(url);
}

function isTokenizedFrontLoginUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return /\/(?:ecommercevforcesite|promocash)\/login$/i.test(parsed.pathname) && Boolean(parsed.searchParams.get('c'));
  } catch {
    return /\/(?:ecommercevforcesite|promocash)\/login\?[^#]*\bc=/i.test(url);
  }
}

function isCandidateNavigationUrl(url: string): boolean {
  if (isGenericLoginUrl(url)) return false;
  return !isStaticAssetUrl(url);
}

function isStaticAssetUrl(url: string): boolean {
  return /\.(?:gif|png|jpe?g|webp|svg|ico|css|js|woff2?|ttf|eot)(?:[?#]|$)/i.test(url);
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
