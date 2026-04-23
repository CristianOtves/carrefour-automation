const fs = require('fs');
const path = require('path');
const https = require('https');

const scriptFolder = __dirname;
const reportingRoot = fs.existsSync(path.join(scriptFolder, '.env')) ? scriptFolder : path.resolve(scriptFolder, '..');

function loadEnvFile(filePath) {
    if (!fs.existsSync(filePath)) {
        return;
    }

    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);

    lines.forEach((rawLine) => {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) {
            return;
        }

        const equalsIndex = line.indexOf('=');
        if (equalsIndex <= 0) {
            return;
        }

        const key = line.slice(0, equalsIndex).trim();
        let value = line.slice(equalsIndex + 1).trim();

        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
        }

        if (!Object.prototype.hasOwnProperty.call(process.env, key)) {
            process.env[key] = value;
        }
    });
}

loadEnvFile(path.join(reportingRoot, '.env'));

const baseUrl = process.env.JIRA_BASE_URL;
const email = process.env.JIRA_EMAIL;
const apiToken = process.env.JIRA_API_TOKEN;
const bearerToken = process.env.JIRA_BEARER_TOKEN;
const jiraApiVersion = process.env.JIRA_API_VERSION || '2';
const jiraProjectKey = (process.env.JIRAKEY || 'CRM').trim();

function resolveJql(value, fallback) {
    const source = value || fallback;
    return source.replace(/\bJIRAKEY\b/g, jiraProjectKey);
}

const storyJql = resolveJql(
    process.env.JIRA_STORY_JQL,
    `project = ${jiraProjectKey} AND issuetype in (Story, "User Story", Task, Bug)`,
);
const pendingStoryJql = resolveJql(process.env.JIRA_PENDING_STORY_JQL, '');
const epicJql = resolveJql(process.env.JIRA_EPIC_JQL, `project = ${jiraProjectKey} AND issuetype = Epic`);
const testJql = resolveJql(process.env.JIRA_TEST_JQL, 'project = 16384 AND issuetype = Test AND issueLinkType = tests');
const testLinkType = (process.env.JIRA_TEST_LINK_TYPE || 'tests').trim().toLowerCase();
const configuredEpicField = (process.env.JIRA_EPIC_FIELD || '').trim();
const testIssueTypes = (process.env.JIRA_TEST_ISSUE_TYPES || 'Test,Test Case')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
const pageSize = Number(process.env.JIRA_PAGE_SIZE || 100);

const outputDir = path.join(reportingRoot, 'jira-epics');

if (!baseUrl || (!bearerToken && (!email || !apiToken))) {
    console.error(
        'Missing Jira credentials. Required env vars: JIRA_BASE_URL and either JIRA_BEARER_TOKEN or (JIRA_EMAIL + JIRA_API_TOKEN)',
    );
    process.exit(1);
}

function jiraGet(relativePath) {
    return new Promise((resolve, reject) => {
        const tokenValue = (bearerToken || '').trim().replace(/^Bearer\s+/i, '');
        const authHeader = tokenValue
            ? `Bearer ${tokenValue}`
            : `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}`;
        const url = new URL(relativePath, baseUrl);

        const req = https.request(
            {
                protocol: url.protocol,
                hostname: url.hostname,
                port: url.port || 443,
                path: `${url.pathname}${url.search}`,
                method: 'GET',
                headers: {
                    Authorization: authHeader,
                    Accept: 'application/json',
                },
            },
            (res) => {
                let body = '';
                res.on('data', (chunk) => {
                    body += chunk;
                });
                res.on('end', () => {
                    if (res.statusCode < 200 || res.statusCode >= 300) {
                        return reject(new Error(`Jira API ${res.statusCode}: ${body}`));
                    }

                    try {
                        resolve(JSON.parse(body));
                    } catch (error) {
                        reject(new Error(`Failed to parse Jira response: ${error.message}`));
                    }
                });
            },
        );

        req.on('error', reject);
        req.end();
    });
}

async function searchAllIssues(jql, fields) {
    let startAt = 0;
    let total = 0;
    const allIssues = [];

    do {
        const query = new URLSearchParams({
            jql,
            startAt: String(startAt),
            maxResults: String(pageSize),
            fields: fields.join(','),
        });

        const response = await jiraGet(`/rest/api/${jiraApiVersion}/search?${query.toString()}`);
        const issues = response.issues || [];

        total = Number(response.total || 0);
        allIssues.push(...issues);
        startAt += issues.length;

        if (issues.length === 0) {
            break;
        }
    } while (startAt < total);

    return allIssues;
}

async function detectEpicLinkField() {
    const fields = await jiraGet(`/rest/api/${jiraApiVersion}/field`);
    if (!Array.isArray(fields)) {
        return '';
    }

    const exactMatch = fields.find((field) => (field.name || '').trim().toLowerCase() === 'epic link');
    if (exactMatch && exactMatch.id) {
        return exactMatch.id;
    }

    const partialMatch = fields.find((field) => (field.name || '').trim().toLowerCase().includes('epic link'));
    return partialMatch && partialMatch.id ? partialMatch.id : '';
}

function getLinkedTestCaseKeys(issue) {
    const links = issue.fields && Array.isArray(issue.fields.issuelinks) ? issue.fields.issuelinks : [];
    const keys = [];

    links.forEach((link) => {
        const candidates = [link.outwardIssue, link.inwardIssue].filter(Boolean);

        candidates.forEach((candidate) => {
            const issueType = ((candidate.fields || {}).issuetype || {}).name || '';
            if (testIssueTypes.includes(issueType.toLowerCase())) {
                keys.push(candidate.key);
            }
        });
    });

    return [...new Set(keys)];
}

function getRelatedIssueKeysFromLinks(issue, requiredLinkType) {
    const links = issue.fields && Array.isArray(issue.fields.issuelinks) ? issue.fields.issuelinks : [];
    const linkedIssueKeys = [];

    links.forEach((link) => {
        const linkTypeName = (((link || {}).type || {}).name || '').trim().toLowerCase();
        if (requiredLinkType && linkTypeName && linkTypeName !== requiredLinkType) {
            return;
        }

        if (link.outwardIssue && link.outwardIssue.key) {
            linkedIssueKeys.push(link.outwardIssue.key);
        }

        if (link.inwardIssue && link.inwardIssue.key) {
            linkedIssueKeys.push(link.inwardIssue.key);
        }
    });

    return [...new Set(linkedIssueKeys)];
}

function buildManualTestMap(testIssues) {
    const manualTestsByStoryKey = {};

    testIssues.forEach((testIssue) => {
        const testKey = testIssue.key;
        if (!testKey) {
            return;
        }

        const linkedIssueKeys = getRelatedIssueKeysFromLinks(testIssue, testLinkType);
        linkedIssueKeys.forEach((linkedKey) => {
            if (!manualTestsByStoryKey[linkedKey]) {
                manualTestsByStoryKey[linkedKey] = new Set();
            }
            manualTestsByStoryKey[linkedKey].add(testKey);
        });
    });

    const result = {};
    Object.keys(manualTestsByStoryKey).forEach((storyKey) => {
        result[storyKey] = [...manualTestsByStoryKey[storyKey]].sort();
    });

    return result;
}

function resolveEpicKey(issue, epicFieldCandidates) {
    const parent = (issue.fields || {}).parent;
    const parentType = ((((parent || {}).fields || {}).issuetype || {}).name || '').toLowerCase();
    if (parent && parent.key && parentType === 'epic') {
        return parent.key;
    }

    for (const fieldId of epicFieldCandidates) {
        const epicLinkValue = (issue.fields || {})[fieldId];
        if (!epicLinkValue) {
            continue;
        }

        if (typeof epicLinkValue === 'string') {
            return epicLinkValue;
        }

        if (typeof epicLinkValue === 'object' && epicLinkValue.key) {
            return epicLinkValue.key;
        }
    }

    return '';
}

const OOS_LABEL_SET = new Set(["manual", "oos", "noqa", "duplicated", "descoped", "no-automation", "noautomation", "no_automation"]);
const OOS_REASON_LABEL_SET = new Set(["manual", "oos", "noqa", "no-automation", "noautomation", "no_automation"]);

function normalizeStory(issue, epicName, epicKey, manualTestsByStoryKey, pendingStoryKeySet) {
  const fields = issue.fields || {};
  const linkedFromStories = getLinkedTestCaseKeys(issue);
  const linkedFromTests = manualTestsByStoryKey[issue.key] || [];
  const linkedTestCases = [...new Set([...linkedFromStories, ...linkedFromTests])].sort();
  const labels = Array.isArray(fields.labels) ? fields.labels : [];
  const normalizedLabels = labels.map(l => String(l || "").trim().toLowerCase());

  const isOOS = normalizedLabels.some(l => OOS_LABEL_SET.has(l));
    const isAutomated = normalizedLabels.includes('automated');
  const matchedReasonLabel = normalizedLabels.find(l => OOS_REASON_LABEL_SET.has(l));
  const automationOOSReason = matchedReasonLabel
    ? labels.find(l => String(l || "").trim().toLowerCase() === matchedReasonLabel) || matchedReasonLabel
    : "";

  return {
    epicName,
    record: {
      epic_key: epicKey || "",
      story_id: issue.key || "",
      story_status: (fields.status || {}).name || "",
      story_summary: fields.summary || "",
      labels,
    pending_by_jql: pendingStoryKeySet ? pendingStoryKeySet.has(issue.key) : true,
            automation: isOOS ? "OOS" : isAutomated ? "yes" : "",
      automation_tc_id: linkedTestCases.join(", "),
      automation_OOS_reason: automationOOSReason,
            automation_status: isOOS ? "" : isAutomated ? "done" : ""
    }
  };
}

function sanitizeFileName(epicName) {
    const sanitized = epicName
        .replace(/[\s\/\\:]+/g, '_')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');

    return sanitized || 'No_Epic';
}

function shouldPreserveManualRow(existingRecord) {
    if (!existingRecord || typeof existingRecord !== 'object') {
        return false;
    }

    const manualIsOOS =
        String(existingRecord.manual || '')
            .trim()
            .toUpperCase() === 'OOS';
    const manualReason = String(existingRecord.manual_oos_reason || '').trim();
    const automationTcIsOOS =
        String(existingRecord.automation_tc_id || '')
            .trim()
            .toUpperCase() === 'OOS';
    const automationReason = String(existingRecord.automation_OOS_reason || '').trim();

    return (manualIsOOS && manualReason.length > 0) || (automationTcIsOOS && automationReason.length > 0);
}

function readExistingEpicRecords(filePath) {
    if (!fs.existsSync(filePath)) {
        return [];
    }

    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const firstKey = Object.keys(parsed || {})[0];
        const records = firstKey ? parsed[firstKey] : [];
        return Array.isArray(records) ? records : [];
    } catch {
        return [];
    }
}

function loadExistingRecords(filePath, epicName) {
  if (!fs.existsSync(filePath)) {
    return {};
  }

  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const records = raw[epicName] || [];
    const map = {};
    records.forEach(record => {
      if (record.story_id) {
        map[record.story_id] = record;
      }
    });
    return map;
  } catch {
    return {};
  }
}

function writeEpicFiles(epicBuckets) {
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, {recursive: true});
    }

  Object.keys(epicBuckets).forEach(epicName => {
    const fileName = `${sanitizeFileName(epicName)}.json`;
    const filePath = path.join(outputDir, fileName);

    const existingMap = loadExistingRecords(filePath, epicName);

    const merged = epicBuckets[epicName].map(record => {
      const existing = existingMap[record.story_id];
      // Never remove automation_OOS_reason if it was manually set
      if (existing && existing.automation_OOS_reason && !record.automation_OOS_reason) {
        return { ...record, automation_OOS_reason: existing.automation_OOS_reason };
      }
      return record;
    });

    const payload = {
      [epicName]: merged
    };

    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
  });
}

async function run() {
    console.log('Resolving epic field...');
    const detectedEpicField = await detectEpicLinkField();
    const epicFieldCandidates = [...new Set([configuredEpicField, detectedEpicField].filter(Boolean))];

    if (epicFieldCandidates.length === 0) {
        throw new Error('Could not detect Jira Epic Link field. Set JIRA_EPIC_FIELD in .env.');
    }

    if (configuredEpicField && detectedEpicField && configuredEpicField !== detectedEpicField) {
        console.warn(
            `Configured JIRA_EPIC_FIELD (${configuredEpicField}) differs from detected field (${detectedEpicField}). Trying both.`,
        );
    }

    console.log(`Using epic field candidate(s): ${epicFieldCandidates.join(', ')}`);

    console.log('Fetching epics...');
    const epics = await searchAllIssues(epicJql, ['summary']);

    const epicKeyToName = {};
    epics.forEach((epic) => {
        const summary = ((epic.fields || {}).summary || '').trim();
        epicKeyToName[epic.key] = summary || epic.key;
    });

    console.log('Fetching stories...');
    const stories = await searchAllIssues(storyJql, [
        'summary',
        'status',
        'labels',
        'issuetype',
        'parent',
        ...epicFieldCandidates,
        'issuelinks',
    ]);

    let pendingStoryKeySet = null;
    if (String(pendingStoryJql || '').trim()) {
        console.log('Fetching pending cucumber story keys...');
        const pendingStories = await searchAllIssues(pendingStoryJql, ['summary']);
        pendingStoryKeySet = new Set(pendingStories.map((issue) => issue.key).filter(Boolean));
        console.log(`Pending cucumber key set size: ${pendingStoryKeySet.size}`);
    }

    console.log('Fetching test cases...');
    const testCases = await searchAllIssues(testJql, ['issuelinks']);
    const manualTestsByStoryKey = buildManualTestMap(testCases);

    const epicBuckets = {};

    stories.forEach((issue) => {
        const epicKey = resolveEpicKey(issue, epicFieldCandidates);
        const epicName = epicKey ? epicKeyToName[epicKey] || epicKey : 'No Epic';

        if (!epicBuckets[epicName]) {
            epicBuckets[epicName] = [];
        }

        const story = normalizeStory(issue, epicName, epicKey, manualTestsByStoryKey, pendingStoryKeySet);
        epicBuckets[epicName].push(story.record);
    });

    writeEpicFiles(epicBuckets);

    console.log(`Done. Generated ${Object.keys(epicBuckets).length} epic file(s) in ${outputDir}`);
}

run().catch((error) => {
    console.error('Failed to generate epic JSON files:');
    console.error(error.message);
    process.exit(1);
});
