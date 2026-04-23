const fs = require('fs');
const https = require('https');
const path = require('path');
const {execFileSync} = require('child_process');
const {generateStandaloneTestResultsReport} = require('./generate-test-results-report');

// Global error handlers for any uncaught errors
process.on('uncaughtException', (error) => {
    console.error('=== UNCAUGHT EXCEPTION ===');
    console.error('Error:', error?.message || String(error));
    console.error('Stack:', error?.stack || '(no stack)');
    process.exit(1);
});

process.on('unhandledRejection', (reason) => {
    console.error('=== UNHANDLED REJECTION ===');
    console.error('Reason:', reason?.message || String(reason));
    console.error('Stack:', reason?.stack || '(no stack)');
    process.exit(1);
});

const scriptFolder = __dirname;
const reportingRoot = fs.existsSync(path.join(scriptFolder, '.env')) ? scriptFolder : path.resolve(scriptFolder, '..');
const preferredDataFolder = path.join(reportingRoot, 'jira-epics');
const legacyDataFolder = path.join(reportingRoot, 'data', 'jira-epics');
const oldLegacyDataFolder = path.join(reportingRoot, 'JiraEpics');
const hasJsonFiles = (folderPath) =>
    fs.existsSync(folderPath) && fs.readdirSync(folderPath).some((fileName) => fileName.endsWith('.json'));
const dataFolder = hasJsonFiles(preferredDataFolder)
    ? preferredDataFolder
    : hasJsonFiles(legacyDataFolder)
      ? legacyDataFolder
      : hasJsonFiles(oldLegacyDataFolder)
        ? oldLegacyDataFolder
        : preferredDataFolder;
const reportsFolder = path.join(reportingRoot, 'reports');
const unifiedReportFileName = 'Automation_Report.html';


function loadLatestTestRunSummary() {
    const latestStatusPath = path.join(reportsFolder, 'latest-test-status.json');
    const fallback = {
        executedTotal: 0,
        passed: 0,
        failed: 0,
        aborted: 0,
    };

    if (!fs.existsSync(latestStatusPath)) {
        return fallback;
    }

    try {
        const parsed = JSON.parse(fs.readFileSync(latestStatusPath, 'utf8'));
        const epics = Array.isArray(parsed.epics) ? parsed.epics : [];
        const tests = epics.flatMap((epic) =>
            (Array.isArray(epic.specs) ? epic.specs : []).flatMap((spec) => (Array.isArray(spec.tests) ? spec.tests : [])),
        );

        return tests.reduce(
            (acc, test) => {
                const status = String((((test || {}).latest || {}).status || '')).trim().toUpperCase();
                acc.executedTotal += 1;

                if (status === 'PASS') {
                    acc.passed += 1;
                } else if (status === 'FAIL') {
                    acc.failed += 1;
                } else {
                    acc.aborted += 1;
                }

                return acc;
            },
            {
                executedTotal: 0,
                passed: 0,
                failed: 0,
                aborted: 0,
            },
        );
    } catch {
        return fallback;
    }
}

function findWorkspaceRoot(startDir) {
    let currentDir = path.resolve(startDir);

    while (true) {
        if (fs.existsSync(path.join(currentDir, 'package.json'))) {
            return currentDir;
        }

        const parentDir = path.dirname(currentDir);
        if (parentDir === currentDir) {
            return startDir;
        }

        currentDir = parentDir;
    }
}

const workspaceRoot = findWorkspaceRoot(reportingRoot);
const styledProjectFolder = path.join(reportingRoot, 'Styling');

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

const jiraBaseUrl = String(process.env.JIRA_BASE_URL || 'https://christiestech.atlassian.net')
    .trim()
    .replace(/\/+$/, '');
const jiraProjectKey = String(process.env.JIRAKEY || '').trim();
const jiraEmail = String(process.env.JIRA_EMAIL || '').trim();
const jiraApiToken = String(process.env.JIRA_API_TOKEN || '').trim();
const jiraBearerToken = String(process.env.JIRA_BEARER_TOKEN || '').trim();
const jiraApiVersion = String(process.env.JIRA_API_VERSION || '2').trim();
const jiraBugJql = String(process.env.JIRA_BUG_JQL || '').trim();
const jiraBugRootCauseField = String(process.env.JIRA_BUG_ROOT_CAUSE_FIELD || '').trim();
const jiraBugIssueTypes = String(process.env.JIRA_BUG_ISSUE_TYPES || 'Bug,Sub-Defect')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

function resolveJqlTemplate(jql) {
    return String(jql || '').replace(/\bJIRAKEY\b/g, jiraProjectKey);
}

const jiraUncoveredStoryJql = resolveJqlTemplate(
    process.env.JIRA_UNCOVERED_STORY_JQL || 
    `project = ${jiraProjectKey} AND "Requirement Status" = UNCOVERED AND issuetype = Story`
).trim();

function normalizeIssueKey(issueKey) {
    const value = String(issueKey || '').trim();
    if (!value) {
        return '';
    }

    if (/^[A-Z][A-Z0-9_]*-\d+$/i.test(value)) {
        return value.toUpperCase();
    }

    if (/^\d+$/.test(value) && jiraProjectKey) {
        return `${jiraProjectKey}-${value}`;
    }

    return value;
}

function buildIssueUrl(issueKey) {
    const normalizedKey = normalizeIssueKey(issueKey);
    if (!normalizedKey) {
        return '#';
    }
    return `${jiraBaseUrl}/browse/${normalizedKey}`;
}

function getJiraAuthHeader() {
    const tokenValue = jiraBearerToken.replace(/^Bearer\s+/i, '');
    if (tokenValue) {
        return `Bearer ${tokenValue}`;
    }

    if (jiraEmail && jiraApiToken) {
        return `Basic ${Buffer.from(`${jiraEmail}:${jiraApiToken}`).toString('base64')}`;
    }

    return '';
}

function jiraGet(relativePath) {
    return new Promise((resolve, reject) => {
        const authHeader = getJiraAuthHeader();
        if (!jiraBaseUrl || !authHeader) {
            reject(new Error('Missing Jira credentials for bug reporting.'));
            return;
        }

        const url = new URL(relativePath, jiraBaseUrl);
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
                        reject(new Error(`Jira API ${res.statusCode}: ${body}`));
                        return;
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
    const pageSize = 100;
    let startAt = 0;
    let issues = [];

    while (true) {
        const query = new URLSearchParams({
            jql,
            startAt: String(startAt),
            maxResults: String(pageSize),
            fields: fields.join(','),
        });
        const payload = await jiraGet(`/rest/api/${jiraApiVersion}/search?${query.toString()}`);
        const pageIssues = Array.isArray(payload.issues) ? payload.issues : [];
        issues = issues.concat(pageIssues);

        if (pageIssues.length === 0 || issues.length >= Number(payload.total || 0)) {
            return issues;
        }

        startAt += pageIssues.length;
    }
}

async function resolveBugRootCauseFieldId() {
    if (jiraBugRootCauseField) {
        return jiraBugRootCauseField;
    }

    try {
        const fields = await jiraGet(`/rest/api/${jiraApiVersion}/field`);
        const match = (Array.isArray(fields) ? fields : []).find((field) =>
            /root cause/i.test(String((field || {}).name || '')),
        );
        return match ? String(match.id || '').trim() : '';
    } catch (error) {
        console.warn('Could not resolve Jira Root cause field for bugs.');
        console.warn(error && error.message ? error.message : String(error));
        return '';
    }
}

function normalizeLabelSet(labels) {
    return new Set(
        (Array.isArray(labels) ? labels : [])
            .map((label) => String(label || '').trim().toLowerCase())
            .filter(Boolean),
    );
}

function isStoryIssueType(issueTypeName) {
    const normalized = String(issueTypeName || '').trim().toLowerCase();
    return normalized === 'story' || normalized === 'user story';
}

function extractRelatedStoryKeys(issue) {
    const fields = (issue || {}).fields || {};
    const storyKeys = new Set();

    const parent = fields.parent || null;
    const parentType = (((parent || {}).fields || {}).issuetype || {}).name;
    if (parent && parent.key && isStoryIssueType(parentType)) {
        storyKeys.add(String(parent.key).trim().toUpperCase());
    }

    const links = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
    links.forEach((link) => {
        const linkedIssue = link.outwardIssue || link.inwardIssue;
        const linkedType = ((((linkedIssue || {}).fields || {}).issuetype || {}).name || '');
        if (linkedIssue && linkedIssue.key && isStoryIssueType(linkedType)) {
            storyKeys.add(String(linkedIssue.key).trim().toUpperCase());
        }
    });

    return [...storyKeys];
}

function formatSecondsToDuration(totalSeconds) {
    const normalized = Math.max(0, Number(totalSeconds) || 0);
    const hours = Math.floor(normalized / 3600);
    const minutes = Math.floor((normalized % 3600) / 60);
    const seconds = normalized % 60;

    if (hours > 0) {
        return `${hours}h ${String(minutes).padStart(2, '0')}m`;
    }
    if (minutes > 0) {
        return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
    }
    return `${seconds}s`;
}

function buildDefaultBugJql() {
    const quotedTypes = jiraBugIssueTypes.map((value) => `"${value.replace(/"/g, '\\"')}"`).join(', ');
    return `project = ${jiraProjectKey} AND issuetype in (${quotedTypes})`;
}

async function fetchBugReportSummary(flatStories) {
    const excludedStoryLabels = new Set(['noqa', 'descoped', 'duplicated']);
    const eligibleStoryKeys = new Set(
        flatStories
            .filter((item) => {
                const labels = normalizeLabelSet(item.labels);
                for (const label of excludedStoryLabels) {
                    if (labels.has(label)) {
                        return false;
                    }
                }
                return Boolean(item.id);
            })
            .map((item) => normalizeIssueKey(item.id))
            .filter(Boolean),
    );

    if (!jiraBaseUrl || !getJiraAuthHeader()) {
        return {
            metrics: {total: 0, open: 0, closed: 0, ratio: 0, averageTimeSpentSeconds: 0, averageTimeSpentText: '0s'},
            items: [],
        };
    }

    const rootCauseFieldId = await resolveBugRootCauseFieldId();
    const fields = ['summary', 'status', 'timespent', 'created', 'statuscategorychangedate', 'parent', 'issuelinks'];
    if (rootCauseFieldId) {
        fields.push(rootCauseFieldId);
    }

    let issues = [];
    try {
        issues = await searchAllIssues(jiraBugJql || buildDefaultBugJql(), fields);
    } catch (error) {
        console.warn('Failed to fetch Jira bugs for report metrics.');
        console.warn(error && error.message ? error.message : String(error));
        return {
            metrics: {total: 0, open: 0, closed: 0, ratio: 0, averageTimeSpentSeconds: 0, averageTimeSpentText: '0s'},
            items: [],
        };
    }

    const items = issues
        .map((issue) => {
            const fieldsMap = issue.fields || {};
            const relatedStoryKeys = extractRelatedStoryKeys(issue).filter((storyKey) => eligibleStoryKeys.has(storyKey));
            if (relatedStoryKeys.length === 0) {
                return null;
            }

            const rawRootCause = rootCauseFieldId ? fieldsMap[rootCauseFieldId] : '';
            const rootCause =
                rawRootCause && typeof rawRootCause === 'object'
                    ? String(rawRootCause.value || rawRootCause.name || rawRootCause.id || '').trim()
                    : String(rawRootCause || '').trim();
            const status = (((fieldsMap.status || {}).name) || '').trim();
            const statusCategoryKey = ((((fieldsMap.status || {}).statusCategory || {}).key) || '').trim().toLowerCase();
            const timeSpentSeconds = Math.max(0, Number(fieldsMap.timespent) || 0);
            const createdAt = String(fieldsMap.created || '').trim();
            const statusChangedAt = String(fieldsMap.statuscategorychangedate || '').trim();

            return {
                key: String(issue.key || '').trim(),
                link: buildIssueUrl(issue.key),
                summary: String(fieldsMap.summary || '').trim(),
                status,
                statusCategoryKey,
                rootCause: rootCause || 'Unspecified',
                createdAt,
                statusChangedAt,
                timeSpentSeconds,
                timeSpentText: formatSecondsToDuration(timeSpentSeconds),
                storyKeys: relatedStoryKeys,
            };
        })
        .filter(Boolean)
        .sort((a, b) => {
            const aClosed = a.statusCategoryKey === 'done' ? 1 : 0;
            const bClosed = b.statusCategoryKey === 'done' ? 1 : 0;
            if (aClosed !== bClosed) {
                return aClosed - bClosed;
            }
            return a.key.localeCompare(b.key);
        });

    const total = items.length;
    const open = items.filter((item) => item.statusCategoryKey !== 'done').length;
    const closed = total - open;
    const averageTimeSpentSeconds =
        total > 0 ? Math.round(items.reduce((sum, item) => sum + item.timeSpentSeconds, 0) / total) : 0;
    const ratio = eligibleStoryKeys.size > 0 ? Number(((total / eligibleStoryKeys.size) * 100).toFixed(1)) : 0;

    return {
        metrics: {
            total,
            open,
            closed,
            ratio,
            averageTimeSpentSeconds,
            averageTimeSpentText: formatSecondsToDuration(averageTimeSpentSeconds),
        },
        items,
    };
}

async function fetchUncoveredStories() {
    if (!jiraBaseUrl || !getJiraAuthHeader() || !jiraUncoveredStoryJql) {
        return [];
    }

    let issues = [];
    try {
        issues = await searchAllIssues(jiraUncoveredStoryJql, ['summary', 'status', 'parent', 'customfield_10109']);
    } catch (error) {
        console.warn('Failed to fetch uncovered stories from Jira.');
        console.warn(error && error.message ? error.message : String(error));
        return [];
    }

    return issues
        .map((issue) => {
            const fieldsMap = issue.fields || {};
            const status = (((fieldsMap.status || {}).name) || '').trim();
            
            // Try to get epic from customfield_10109 (configurable field)
            let epicLink = '';
            if (fieldsMap.customfield_10109) {
                epicLink = String(fieldsMap.customfield_10109 || '').trim();
            }
            
            // If no epic found, use "Uncategorized"
            const epic = epicLink || 'Uncategorized';

            return {
                id: String(issue.key || '').trim(),
                link: buildIssueUrl(issue.key),
                title: String(fieldsMap.summary || '').trim(),
                status,
                epic,
            };
        })
        .filter((item) => item.id && item.title);
}

function escapeString(value) {
    return String(value || '')
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"');
}

function toStyledStatus(item) {
    const automationValue = String(item.automation || '')
        .trim()
        .toLowerCase();
    const automationStatus = String(item.automation_status || '')
        .trim()
        .toLowerCase();

    if (automationValue === 'yes') {
        if (automationStatus === 'done') return 'done';
        if (automationStatus === 'in progress') return 'inProgress';
        return 'todo';
    }

    return 'todo';
}

function hasNoAutomationStatus(value) {
    const normalized = String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[-_\s]+/g, '');
    return normalized === 'noautomation';
}

function isPendingByJql(item) {
    const raw = item ? item.pending_by_jql : undefined;
    if (raw === undefined || raw === null || raw === '') {
        return false;
    }
    if (typeof raw === 'boolean') {
        return raw;
    }
    return String(raw).trim().toLowerCase() === 'true';
}

function normalizeLabels(labels) {
    return (Array.isArray(labels) ? labels : [])
        .map((label) =>
            String(label || '')
                .trim()
                .toLowerCase(),
        )
        .filter(Boolean);
}

function getNoAutomationLabel(labels) {
  const normalized = normalizeLabels(labels);
  if (normalized.includes("noqa")) {
    return "no QA";
  }
  if (normalized.includes("descoped")) {
    return "Descoped";
  }
    if (normalized.includes("no-automation") || normalized.includes("noautomation") || normalized.includes("no_automation")) {
    return "No automation";
  }
  return "";
}

function getAutomationOOSReason(labels, automationOOSReason) {
  if (automationOOSReason) {
    return automationOOSReason;
  }

  const normalized = normalizeLabels(labels);
  const sourceLabels = Array.isArray(labels) ? labels : [];
  const matchedReasonLabel = ["manual", "oos", "noqa", "descoped"].find(label => normalized.includes(label));

  if (!matchedReasonLabel) {
    return "";
  }

  return sourceLabels.find(label => String(label || "").trim().toLowerCase() === matchedReasonLabel) || matchedReasonLabel;
}

function buildCoverageTrend(generatedAt, totalCoverage) {
    if (!fs.existsSync(reportsFolder)) {
        fs.mkdirSync(reportsFolder, {recursive: true});
    }

    const historyPath = path.join(reportsFolder, 'coverage-history.json');
    let history = [];

    if (fs.existsSync(historyPath)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
            if (Array.isArray(parsed)) {
                history = parsed;
            }
        } catch (error) {
            history = [];
        }
    }

    const currentPoint = {
        timestamp: generatedAt.toISOString(),
        coverage: totalCoverage,
    };

    if (!history.some((item) => item.timestamp === currentPoint.timestamp)) {
        history.push(currentPoint);
    }

    const dedupedHistory = new Map();

    history
        .filter((item) => item && item.timestamp)
        .forEach((item) => {
            const itemDate = new Date(item.timestamp);
            if (Number.isNaN(itemDate.getTime())) {
                return;
            }

            const dayKey = itemDate.toISOString().slice(0, 10);
            const coverageValue = Number(item.coverage || 0);
            const dedupeKey = `${dayKey}:${coverageValue}`;
            const existing = dedupedHistory.get(dedupeKey);

            if (!existing || itemDate.getTime() > new Date(existing.timestamp).getTime()) {
                dedupedHistory.set(dedupeKey, {
                    timestamp: item.timestamp,
                    coverage: coverageValue,
                });
            }
        });

    history = Array.from(dedupedHistory.values()).sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
    );

    fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), 'utf8');

    const normalizedHistory = history
        .map((item) => ({
            timestamp: item.timestamp,
            coverage: Number(item.coverage || 0),
        }))
        .filter((item) => Number.isFinite(item.coverage));

    if (normalizedHistory.length === 0) {
        const fallbackPoint = {label: 'Now', week: 'Now', coverage: Number(totalCoverage || 0), order: 0};
        return {
            weekly: [fallbackPoint],
            monthly: [fallbackPoint],
        };
    }

    const aggregateByPeriod = (items, mode) => {
        const byPeriod = new Map();

        items.forEach((item) => {
            const date = new Date(item.timestamp);
            if (Number.isNaN(date.getTime())) {
                return;
            }

            let key = '';
            if (mode === 'weekly') {
                const weekStart = new Date(date);
                const day = weekStart.getDay();
                const diffToMonday = (day + 6) % 7;
                weekStart.setDate(weekStart.getDate() - diffToMonday);
                weekStart.setHours(0, 0, 0, 0);
                key = weekStart.toISOString().slice(0, 10);
            } else {
                key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
            }

            const existing = byPeriod.get(key);
            if (!existing || new Date(item.timestamp).getTime() > new Date(existing.timestamp).getTime()) {
                byPeriod.set(key, item);
            }
        });

        const sorted = Array.from(byPeriod.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .slice(-12)
            .map(([, item], index) => {
                const date = new Date(item.timestamp);
                const day = String(date.getDate()).padStart(2, '0');
                const month = String(date.getMonth() + 1).padStart(2, '0');
                const year = String(date.getFullYear());
                const label =
                    mode === 'weekly' ? `${day}/${month}` : date.toLocaleString('en-US', {month: 'short'}) + ` ${year}`;

                return {
                    label,
                    week: label,
                    coverage: Number(item.coverage || 0),
                    order: index,
                };
            });

        return sorted.length > 0
            ? sorted
            : [{label: 'Now', week: 'Now', coverage: Number(totalCoverage || 0), order: 0}];
    };

    return {
        weekly: aggregateByPeriod(normalizedHistory, 'weekly'),
        monthly: aggregateByPeriod(normalizedHistory, 'monthly'),
    };
}

function writeStyledReportData(data, oosOnlyData, flatStories, generatedAt, bugSummary, uncoveredStories) {
    const outputPath = path.join(styledProjectFolder, 'src', 'app', 'data', 'reportData.ts');

    if (!fs.existsSync(path.dirname(outputPath))) {
        return;
    }

    const totals = data.reduce(
        (acc, epic) => {
            acc.totalYes += epic.totalYes;
            acc.done += epic.done;
            acc.inProgress += epic.inProgress;
            acc.pending += epic.pending.length;
            return acc;
        },
        {totalYes: 0, done: 0, inProgress: 0, pending: 0},
    );

    const totalWeightedDone = totals.done + totals.inProgress * 0.5;
    const totalCoverage = totals.totalYes === 0 ? 0 : Math.round((totalWeightedDone / totals.totalYes) * 100);
    const todo = totals.totalYes - totals.done - totals.inProgress;

    const comparableStories = flatStories.filter((item) => {
        const labels = Array.isArray(item.labels) ? item.labels : [];
        const normalizedLabels = labels.map((label) => String(label || '').trim().toLowerCase());
        const hasManualLabel = normalizedLabels.includes('manual');
        if (hasManualLabel) {
            return true;
        }

        const automationValue = String(item.automation || '')
            .trim()
            .toLowerCase();
        const noAutomationStatus = hasNoAutomationStatus(item.automation_status);
        return automationValue !== 'oos' && !noAutomationStatus && !getNoAutomationLabel(item.labels);
    });

    const manualCount = comparableStories.filter((item) => {
        const labels = Array.isArray(item.labels) ? item.labels : [];
        const normalizedLabels = labels.map((label) => String(label || '').trim().toLowerCase());
        return normalizedLabels.includes('manual');
    }).length;

    const automatedCount = comparableStories.length - manualCount;

    const latestTestRunSummary = loadLatestTestRunSummary();
    const totalTestCases = automatedCount;
    const testRunsPassed = latestTestRunSummary.passed;
    const testRunsFailed = latestTestRunSummary.failed;
    const testRunsAborted = latestTestRunSummary.aborted;
    const executedCount = testRunsPassed + testRunsFailed + testRunsAborted;
    const testRunsTodo = Math.max(0, totalTestCases - executedCount);
    const testRunsTotal = totalTestCases;

    const allEpicsForStyled = [...data, ...oosOnlyData];

    const epicsForStyled = allEpicsForStyled.map((epic, index) => {
        const epicItems = flatStories.filter((item) => item.epic === epic.epic);
        const inScopeItems = epicItems
            .filter((item) => {
                const automationValue = String(item.automation || '')
                    .trim()
                    .toLowerCase();
                const noAutomationStatus = hasNoAutomationStatus(item.automation_status);
                const isOutOfScope = automationValue === 'oos' || noAutomationStatus || Boolean(getNoAutomationLabel(item.labels));
                if (isOutOfScope) {
                    return false;
                }

                return automationValue === 'yes' || automationValue === '';
            })
            .map((item) => {
                const coverage = Number(item.automation_coverage_pct);
                const hasCoverage = Number.isFinite(coverage) && coverage > 0;
                const coverageLabel = hasCoverage ? ` · AC Coverage ${coverage}%` : '';
                const storyStatus = String(item.story_status || '').trim();

                return {
                    id: item.id,
                    link: buildIssueUrl(item.id),
                    title: `${item.story_summary || item.id}${coverageLabel}`,
                    status: toStyledStatus(item),
                    type:
                        String(item.automation || '')
                            .trim()
                            .toLowerCase() === 'yes'
                            ? 'automated'
                            : 'manual',
                    storyStatus,
                };
            });

        const outOfScopeItems = epic.oos.map((item) => ({
            id: item.id,
            title: item.title || item.id,
            link: buildIssueUrl(item.id),
            reason: item.label_oos_reason || item.automation_OOS_reason || item.manual_oos_reason || 'Out of scope',
        }));

        const styledDone = inScopeItems.filter((item) => item.status === 'done').length;
        const styledInProgress = inScopeItems.filter((item) => item.status === 'inProgress').length;
        const styledTodo = inScopeItems.filter((item) => item.status === 'todo').length;
        const styledTotal = Math.max(1, inScopeItems.length);

        return {
            id: epic.epicKey || (epic.epic === 'No Epic' ? 'NO-EPIC' : `EP-${String(index + 1).padStart(3, '0')}`),
            title: epic.epic,
            completion: epic.coverage,
            stories: {
                total: styledTotal,
                done: styledDone,
                inProgress: styledInProgress,
                todo: styledTodo,
            },
            inScopeItems,
            outOfScopeItems,
        };
    });

    const pendingReviewStories = [];
    data.forEach((epic, epicIndex) => {
        epic.pending.forEach((item, pendingIndex) => {
            const manualValue = String(item.manual || '')
                .trim()
                .toLowerCase();
            const automationValue = String(item.automation || '')
                .trim()
                .toLowerCase();
            const reason =
                item.manual_oos_reason ||
                item.automation_OOS_reason ||
                (Number.isFinite(Number(item.automation_coverage_pct))
                    ? `AC coverage: ${Number(item.automation_coverage_pct)}% (${Number(item.automation_ac_completed || 0)}/${Number(item.automation_ac_total || 0)} AC complete)`
                    : '') ||
                (manualValue === 'yes' && automationValue !== 'yes'
                    ? 'Manual coverage exists, automation still pending'
                    : 'Please cover the acceptance criteria with test cases');

            pendingReviewStories.push({
                id: item.id,
                epic:
                    item.epicKey ||
                    (epic.epic === 'No Epic' ? 'NO-EPIC' : `EP-${String(epicIndex + 1).padStart(3, '0')}`),
                epicTitle: epic.epic,
                title: item.title || item.id,
                link: item.link || buildIssueUrl(item.id),
                reason,
                priority: 'medium',
                order: `${epicIndex}-${pendingIndex}`,
            });
        });
    });

    const outOfScopeItems = [...data, ...oosOnlyData]
        .filter((epic) => epic.oos && epic.oos.length > 0)
        .map((epic, index) => ({
            id: `OOS-${String(index + 1).padStart(3, '0')}`,
            title: epic.epic,
            epic: `EP-${String(data.findIndex((d) => d.epic === epic.epic) + 1 || index + 1).padStart(3, '0')}`,
            count: epic.oos.length,
        }));

    const trend = buildCoverageTrend(generatedAt, totalCoverage);
    const weeklyTrend = Array.isArray(trend.weekly) ? trend.weekly : [];
    const monthlyTrend = Array.isArray(trend.monthly) ? trend.monthly : [];
                const content = `export const reportMeta = {
        title: "Carrefour Automation Report",
  project: "${escapeString(jiraProjectKey || 'Jira Project')}",
  generatedAt: new Date("${generatedAt.toISOString()}"),
  version: "dynamic",
};

export const coverageTrendSeries = ${JSON.stringify(
        {
            weekly: weeklyTrend,
            monthly: monthlyTrend,
        },
        null,
        2,
    )};

export const coverageTrend = ${JSON.stringify(weeklyTrend, null, 2)};

export const keyMetrics = ${JSON.stringify(
        {
            totalCoverage,
            inScope: {
                total: totals.totalYes,
                todo,
                inProgress: totals.inProgress,
                done: totals.done,
            },
            testCases: {
                manual: manualCount,
                automated: automatedCount,
            },
            testRuns: {
                total: testRunsTotal,
                passed: testRunsPassed,
                failed: testRunsFailed,
                todo: testRunsTodo,
                aborted: testRunsAborted,
            },
            pendingReview: totals.pending + (uncoveredStories ? uncoveredStories.length : 0),
            bugs: bugSummary.metrics,
        },
        null,
        2,
    )};

export const epics = ${JSON.stringify(epicsForStyled, null, 2)};

export const bugs = ${JSON.stringify(bugSummary.items, null, 2)};

export const uncoveredStories = ${JSON.stringify(uncoveredStories || [], null, 2)};

export const pendingReviewStories = ${JSON.stringify(
        pendingReviewStories.sort((a, b) => a.order.localeCompare(b.order)).map(({order, ...rest}) => rest),
        null,
        2,
    )};

export const outOfScopeItems = ${JSON.stringify(outOfScopeItems, null, 2)};
`;

    fs.writeFileSync(outputPath, content, 'utf8');
    console.log('Styled data generated:', outputPath);
}

function buildStyledReportBundle(generatedAt) {
    const packageJsonPath = path.join(styledProjectFolder, 'package.json');
    if (!fs.existsSync(packageJsonPath)) {
        console.warn('Skipping styled build: Styling project not found.');
        return null;
    }

    const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    console.log('Building Automation Coverage report app...');
    const runBuild = () => {
        execFileSync(npmCommand, ['run', 'build:coverage-report'], {
            cwd: styledProjectFolder,
            stdio: 'inherit',
            env: process.env,
        });
    };

    try {
        runBuild();
    } catch (error) {
        console.warn('Styled build failed. Installing Styling dependencies and retrying...');
        execFileSync(npmCommand, ['install'], {
            cwd: styledProjectFolder,
            stdio: 'inherit',
            env: process.env,
        });
        runBuild();
    }

    const distPath = path.join(styledProjectFolder, 'dist');
    if (!fs.existsSync(distPath)) {
        throw new Error('Styled build completed but dist folder was not found.');
    }

    const distIndexPath = path.join(distPath, 'index.html');
    if (!fs.existsSync(distIndexPath)) {
        throw new Error('Styled build completed but dist/index.html was not found.');
    }

    let styledHtml = fs.readFileSync(distIndexPath, 'utf8');

    styledHtml = styledHtml.replace(/<link[^>]+href=["']([^"']+\.css)["'][^>]*>/g, (match, href) => {
        const cleanHref = String(href || '')
            .replace(/^\.?\//, '')
            .replace(/^\//, '');
        const cssPath = path.join(distPath, cleanHref);
        if (!fs.existsSync(cssPath)) {
            return match;
        }
        const css = fs.readFileSync(cssPath, 'utf8');
        return `<style>\n${css}\n</style>`;
    });

    styledHtml = styledHtml.replace(/<script[^>]+src=["']([^"']+\.js)["'][^>]*><\/script>/g, (match, src) => {
        const cleanSrc = String(src || '')
            .replace(/^\.?\//, '')
            .replace(/^\//, '');
        const jsPath = path.join(distPath, cleanSrc);
        if (!fs.existsSync(jsPath)) {
            return match;
        }
        let js = fs.readFileSync(jsPath, 'utf8');
        const sourceDir = path.posix.dirname(cleanSrc.replace(/\\/g, '/'));
        if (sourceDir && sourceDir !== '.') {
            js = js
                .replace(/from\s*(["'])\.\//g, `from$1./${sourceDir}/`)
                .replace(/import\(\s*(["'])\.\//g, `import($1./${sourceDir}/`)
                .replace(/new\s+URL\(\s*(["'])\.\//g, `new URL($1./${sourceDir}/`);
        }
        return `<script type="module">\n${js}\n</script>`;
    });

    styledHtml = styledHtml.replace(/<link[^>]+rel=["']modulepreload["'][^>]*>\s*/g, '');

    console.log('Styled single-file HTML prepared from dist build.');

    try {
        fs.rmSync(distPath, {recursive: true, force: true});
        console.log('Cleaned temporary Styling dist artifacts.');
    } catch (error) {
        console.warn('Could not clean temporary Styling dist artifacts:', error.message);
    }

    return {
        html: styledHtml,
    };
}

function getStandaloneTestResultsHtml() {
    try {
        return generateStandaloneTestResultsReport({
            workspaceRoot,
            reportingRoot,
            returnHtmlOnly: true,
        });
    } catch (error) {
        console.warn('Failed to generate Test Results HTML.');
        console.warn(error && error.message ? error.message : String(error));
        return null;
    }
}

function cleanupStandaloneOutputs() {
    const staleOutputs = [
        path.join(workspaceRoot, 'Automation_Coverage.html'),
        path.join(workspaceRoot, 'Test_Results.html'),
    ];

    staleOutputs.forEach((filePath) => {
        try {
            fs.rmSync(filePath, {force: true});
        } catch (error) {
            console.warn(`Could not remove stale output: ${filePath}`);
            console.warn(error && error.message ? error.message : String(error));
        }
    });
}

function writeToggleSwitchUnifiedReport(coverageHtml, testResultsHtml) {
    if (!coverageHtml) {
        throw new Error('Coverage HTML is empty.');
    }

    if (!testResultsHtml) {
        throw new Error('Test results HTML is empty.');
    }

    const getCoverageHead = () => {
        const headMatch = coverageHtml.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
        return headMatch ? headMatch[1] : '';
    };

    const getCoverageBody = () => {
        const bodyMatch = coverageHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        return bodyMatch ? bodyMatch[1] : '';
    };

    const getTestResultsBody = () => {
        const bodyMatch = testResultsHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        return bodyMatch ? bodyMatch[1] : '';
    };

    const getTestResultsStyles = () => {
        const styles = Array.from(testResultsHtml.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi))
            .map((match) => match[1])
            .join('\n');
        return styles;
    };

    const unifiedPath = path.join(workspaceRoot, unifiedReportFileName);
    const unifiedHtml = `<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Carrefour Automation Report</title>
    ${getCoverageHead()}
    <style>
        ${getTestResultsStyles()}

        :root {
            --unified-header-height: 52px;
        }

        .report-toggle-header {
            position: sticky;
            top: 0;
            z-index: 999;
            background: #ffffff;
            border-bottom: 1px solid #e5e7eb;
            padding: 10px 16px;
            min-height: var(--unified-header-height);
            box-sizing: border-box;
            display: flex;
            align-items: center;
            gap: 12px;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
        }

        .report-toggle-label {
            font-size: 14px;
            font-weight: 600;
            color: #374151;
            margin: 0;
            white-space: nowrap;
        }

        .toggle-switch {
            position: relative;
            display: inline-flex;
            width: 160px;
            height: 32px;
            background: #e5e7eb;
            border-radius: 999px;
            cursor: pointer;
            transition: background-color 0.3s ease;
            border: none;
            padding: 0;
            margin: 0;
        }

        .toggle-switch.active {
            background: #4f46e5;
        }

        .toggle-switch-slider {
            position: absolute;
            top: 2px;
            left: 2px;
            width: 28px;
            height: 28px;
            background: #ffffff;
            border-radius: 999px;
            transition: left 0.3s ease;
            box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
            z-index: 1;
        }

        .toggle-switch.active .toggle-switch-slider {
            left: calc(100% - 30px);
        }

        .toggle-switch-current {
            position: absolute;
            top: 50%;
            transform: translateY(-50%);
            left: 0;
            width: 100%;
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.05em;
            text-transform: uppercase;
            display: flex;
            align-items: center;
            justify-content: center;
            pointer-events: none;
            z-index: 2;
            color: #666;
        }

        .toggle-switch.active .toggle-switch-current {
            color: #fff;
        }

        .report-section {
            display: none;
        }

        .report-section.active {
            display: block;
        }

        /* Coverage report has a fixed side nav anchored at top:0; push it below the unified header. */
        #coverage-report nav.fixed.left-0.top-0.h-full.w-16 {
            top: var(--unified-header-height) !important;
            height: calc(100vh - var(--unified-header-height)) !important;
        }

        /* Match execution nav placement with coverage nav inside unified report. */
        #execution-report .side-nav {
            top: var(--unified-header-height) !important;
            height: calc(100vh - var(--unified-header-height)) !important;
            padding: 32px 0 !important;
            gap: 4px !important;
        }

        #execution-report .nav-logo {
            margin-bottom: 24px !important;
        }

        #execution-report .side-nav-buttons {
            gap: 4px !important;
        }

        @media (max-width: 768px) {
            .report-toggle-header {
                flex-direction: column;
                align-items: flex-start;
                gap: 12px;
            }
        }
    </style>
</head>
<body>
    <div class="report-toggle-header">
        <label class="report-toggle-label" for="report-toggle">Report:</label>
        <button class="toggle-switch" id="report-toggle" role="switch" aria-checked="false" aria-label="Toggle between Coverage Report and Execution Report">
            <span class="toggle-switch-current" id="report-toggle-current">Coverage</span>
            <span class="toggle-switch-slider"></span>
        </button>
    </div>

    <div id="coverage-report" class="report-section active">
        ${getCoverageBody()}
    </div>

    <div id="execution-report" class="report-section">
        ${getTestResultsBody()}
    </div>

    <script>
        (function() {
            const toggleBtn = document.getElementById('report-toggle');
            const toggleCurrent = document.getElementById('report-toggle-current');
            const coverageSection = document.getElementById('coverage-report');
            const executionSection = document.getElementById('execution-report');

            function updateReportView() {
                const isExecutionActive = toggleBtn.classList.contains('active');

                if (isExecutionActive) {
                    coverageSection.style.display = 'none';
                    executionSection.style.display = 'block';
                    toggleCurrent.textContent = 'Execution';
                    toggleBtn.setAttribute('aria-checked', 'true');
                } else {
                    coverageSection.style.display = 'block';
                    executionSection.style.display = 'none';
                    toggleCurrent.textContent = 'Coverage';
                    toggleBtn.setAttribute('aria-checked', 'false');
                }

                localStorage.setItem('reportToggleState', isExecutionActive ? 'execution' : 'coverage');
                window.dispatchEvent(new Event('resize'));
            }

            toggleBtn.addEventListener('click', () => {
                toggleBtn.classList.toggle('active');
                updateReportView();
            });

            toggleBtn.addEventListener('keydown', (event) => {
                if (event.code === 'Space' || event.code === 'Enter') {
                    event.preventDefault();
                    toggleBtn.click();
                }
            });

            const savedState = localStorage.getItem('reportToggleState');
            if (savedState === 'execution') {
                toggleBtn.classList.add('active');
            }

            updateReportView();
        })();
    </script>
</body>
</html>`;

    fs.writeFileSync(unifiedPath, unifiedHtml, 'utf8');
    console.log('Unified report with toggle:', unifiedPath);
    return unifiedPath;
}

const defaultIncludedStatuses = ['closed', 'testing', 'in progress', 'under review'];

const configuredIncludedStatuses = String(process.env.REPORT_INCLUDED_STATUSES || '').trim();
const includedStatuses = configuredIncludedStatuses
    ? configuredIncludedStatuses
          .split(',')
          .map((value) => value.trim().toLowerCase())
          .filter(Boolean)
    : null;

function refreshJiraEpics() {
    const fetchScript = path.join(scriptFolder, 'fetch-jira-epics.js');
    if (!fs.existsSync(fetchScript)) {
        console.warn('Skipping Jira epic refresh: fetch-jira-epics.js not found.');
        return;
    }

    console.log('Checking Jira credentials...');
    console.log('  jiraBaseUrl:', jiraBaseUrl ? `${jiraBaseUrl.substring(0, 20)}...` : '[empty]');
    console.log('  jiraEmail:', jiraEmail ? `${jiraEmail.substring(0, 10)}...` : '[empty]');
    console.log('  jiraApiToken:', jiraApiToken ? '[set]' : '[empty]');
    console.log('  jiraBearerToken:', jiraBearerToken ? '[set]' : '[empty]');

    const hasJiraCredentials = Boolean(jiraBaseUrl) && Boolean(jiraBearerToken || (jiraEmail && jiraApiToken));
    console.log('  hasJiraCredentials:', hasJiraCredentials);

    if (!hasJiraCredentials) {
        console.log('Checking for existing epic JSON files in:', dataFolder);
        if (hasJsonFiles(dataFolder)) {
            console.log('Found existing epic JSON files, using them.');
            console.warn(
                'Skipping Jira epic refresh: missing Jira credentials in environment, using existing epic JSON files.',
            );
            return;
        }

        throw new Error(
            'Jira credentials are missing and no existing epic JSON files were found. Set JIRA credentials or commit/populate Reporting/jira-epics JSON data before generating the report.',
        );
    }

    console.log('Refreshing Jira epics before report generation...');
    console.log('Starting fetch-jira-epics.js...');
    const heartbeatInterval = setInterval(() => {
        console.log('[heartbeat] Jira fetch still running...');
    }, 10000);

    try {
        execFileSync(process.execPath, [fetchScript], {
            cwd: scriptFolder,
            stdio: 'inherit',
            env: process.env,
            timeout: 120000,
        });
        console.log('Jira fetch completed successfully.');
    } catch (error) {
        clearInterval(heartbeatInterval);
        console.error('Error running fetch-jira-epics.js:', error.message);
        if (hasJsonFiles(dataFolder)) {
            console.warn('Using existing epic JSON files as fallback.');
        } else {
            throw error;
        }
    }
    clearInterval(heartbeatInterval);
}

// --------------------------------------------------
// Load ALL epic JSONs from Reporting/jira-epics
// --------------------------------------------------

refreshJiraEpics();

const epicFolder = dataFolder;

const stories = fs
    .readdirSync(epicFolder)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
        const json = JSON.parse(fs.readFileSync(path.join(epicFolder, f), 'utf8'));
        json.__fileName = f; // inject filename for card titles
        return json;
    });

// --------------------------------------------------
// Flatten JSON structure
// --------------------------------------------------

const flat = [];

stories.forEach((section) => {
    const epicFileName = section.__fileName || 'UNKNOWN';
    Object.keys(section).forEach((epic) => {
        if (epic === '__fileName') return; // ignore injected key
        section[epic].forEach((item) => {
            const normalizedStatus = String(item.story_status || '')
                .trim()
                .toLowerCase();
            if (includedStatuses && (!normalizedStatus || !includedStatuses.includes(normalizedStatus))) {
                return;
            }

            flat.push({
                epic,
                epic_key: item.epic_key || '',
                epicFileName,
                id: item.story_id,
                story_status: item.story_status || '',
                story_summary: item.story_summary || '',
                labels: Array.isArray(item.labels) ? item.labels : [],
                pending_by_jql: item.pending_by_jql,
                automation: String(item.automation || ''),
                automation_status: item.automation_status || '',
                automation_coverage_pct: item.automation_coverage_pct,
                automation_ac_total: item.automation_ac_total,
                automation_ac_completed: item.automation_ac_completed,
                automation_ac_breakdown: item.automation_ac_breakdown || [],
                automation_tc_id: item.automation_tc_id || '',
                manual_tc_id: item.manual_tc_id || '',
                automation_OOS_reason: getAutomationOOSReason(
                    item.labels,
                    item.automation_OOS_reason || item.automation_oos_reason || '',
                ),
                manual: String(item.manual || ''),
                manual_oos_reason: item.manual_oos_reason || '',
            });
        });
    });
});

// --------------------------------------------------
// Build per-epic dataset
// --------------------------------------------------

const epicMap = {};

flat.forEach((item) => {
    if (!epicMap[item.epic]) {
        epicMap[item.epic] = {
            epicKey: item.epic_key || '',
            epicFileName: item.epicFileName, // <<<<<< ADD THIS
            totalYes: 0,
            done: 0,
            inProgress: 0,
            oos: [],
            oosIds: new Set(),
            pending: [],
            epic: item.epic,
        };
    }

    const noAutomationLabel = getNoAutomationLabel(item.labels);
    const isLabelOOS = Boolean(noAutomationLabel);

    const automationValue = String(item.automation || '')
        .trim()
        .toLowerCase();
    const automationTcId = String(item.automation_tc_id || '')
        .trim()
        .toLowerCase();
    const manualValue = String(item.manual || '')
        .trim()
        .toLowerCase();
    const noAutomationStatus = hasNoAutomationStatus(item.automation_status);
    const isIgnored = automationValue === 'oos' || automationTcId === 'oos' || manualValue === 'oos' || noAutomationStatus || isLabelOOS;
    const isInScope = automationValue === 'yes' || automationValue === '';

    if (isInScope && !isIgnored) {
        epicMap[item.epic].totalYes++;
        if (automationValue === 'yes') {
            const normalizedAutomationStatus = (item.automation_status || '').trim().toLowerCase();
            if (normalizedAutomationStatus === 'done') {
                epicMap[item.epic].done++;
            }
            if (normalizedAutomationStatus === 'in progress') {
                epicMap[item.epic].inProgress++;
            }
        }
    }

    if (isIgnored) {
        if (epicMap[item.epic].oosIds.has(item.id)) {
            return;
        }

        epicMap[item.epic].oos.push({
            id: item.id,
            title: item.story_summary || item.id,
            manual: item.manual || '',
            manual_oos_reason: item.manual_oos_reason || '',
            automation: item.automation || '',
            automation_OOS_reason: item.automation_OOS_reason || '',
            label_oos_reason: isLabelOOS ? `Out of scope by Jira label: ${noAutomationLabel}` : '',
        });
        epicMap[item.epic].oosIds.add(item.id);
    }

    // Pending cucumber stories should mirror the Jira story filter result.
    // Any in-scope (not ignored/OOS) story is pending.
    if (!isIgnored && isPendingByJql(item)) {
        epicMap[item.epic].pending.push({
            id: item.id,
            title: item.story_summary || item.id,
            epicKey: item.epic_key || '',
            link: buildIssueUrl(item.id),
            manual: item.manual || '',
            manual_tc_id: item.manual_tc_id || '',
            manual_oos_reason: item.manual_oos_reason || '',
            automation: item.automation || '',
            automation_OOS_reason: item.automation_OOS_reason || '',
            automation_coverage_pct: item.automation_coverage_pct,
            automation_ac_total: item.automation_ac_total,
            automation_ac_completed: item.automation_ac_completed,
        });
    }
});
// --------------------------------------------------
// Convert to array
// --------------------------------------------------

const coverageData = Object.keys(epicMap).map((epic) => {
    const e = epicMap[epic];
    const weightedDone = e.done + e.inProgress * 0.5;
    const coverage = e.totalYes === 0 ? 0 : Math.round((weightedDone / e.totalYes) * 100);

    return {
        epic,
        epicKey: e.epicKey,
        totalYes: e.totalYes,
        done: e.done,
        inProgress: e.inProgress,
        todoCount: e.totalYes - e.done - e.inProgress,
        coverage,
        oos: e.oos,
        pending: e.pending,
    };
});

const normalEpics = [];
const oosOnlyEpics = [];

coverageData.forEach((epic) => {
    if (epic.totalYes === 0 && epic.oos.length > 0 && epic.pending.length === 0) {
        // truly OOS-only (no pending)
        oosOnlyEpics.push(epic);
    } else {
        normalEpics.push(epic);
    }
});
// --------------------------------------------------
// Generate HTML
// --------------------------------------------------

async function generateHTML(data, oosOnlyData) {
    const now = new Date();
    const bugSummary = await fetchBugReportSummary(flat);
    const uncoveredStories = await fetchUncoveredStories();
    writeStyledReportData(data, oosOnlyData, flat, now, bugSummary, uncoveredStories);

    try {
        const styledBuild = buildStyledReportBundle(now);
        if (styledBuild) {
            const testResultsHtml = getStandaloneTestResultsHtml();
            if (testResultsHtml) {
                writeToggleSwitchUnifiedReport(styledBuild.html, testResultsHtml);
                cleanupStandaloneOutputs();
            }
            return;
        }
        throw new Error('Styled report build returned no HTML output.');
    } catch (error) {
        console.error('Failed to build styled report.');
        console.error(error && error.stack ? error.stack : error);
        throw error;
    }
}

generateHTML(normalEpics, oosOnlyEpics).catch((error) => {
    console.error('=== FATAL ERROR ===');
    console.error('Error type:', error?.constructor?.name || typeof error);
    console.error('Error message:', error?.message || String(error));
    console.error('Stack trace:');
    console.error(error?.stack || '(no stack)');
    process.exit(1);
});
