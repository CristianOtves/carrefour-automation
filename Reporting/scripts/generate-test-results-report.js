const fs = require('fs');
const path = require('path');

function escapeHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function toSafeText(value) {
    const withoutAnsi = String(value || '').replace(/\u001b\[[0-9;]*m/g, '').trim();
    const callLogIndex = withoutAnsi.search(/\n\s*Call log:/i);
    if (callLogIndex >= 0) {
        return withoutAnsi.slice(0, callLogIndex).trim();
    }
    return withoutAnsi;
}

function formatDate(value) {
    if (!value) {
        return 'N/A';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return 'N/A';
    }
    return date.toLocaleDateString('en-GB', {day: '2-digit', month: 'long', year: 'numeric'});
}

function formatTime(value) {
    if (!value) {
        return 'N/A';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return 'N/A';
    }
    return date.toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'});
}

function formatDateTime(value) {
    if (!value) {
        return 'N/A';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return 'N/A';
    }
    return `${date.toLocaleDateString('en-GB', {day: '2-digit', month: 'short', year: 'numeric'})} ${date.toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'})}`;
}

function formatDuration(ms) {
    const numeric = Number(ms);
    if (!Number.isFinite(numeric) || numeric < 0) {
        return 'N/A';
    }
    if (numeric < 1000) {
        return `${Math.round(numeric)}ms`;
    }
    return `${(numeric / 1000).toFixed(1)}s`;
}

function statusBadge(status) {
    const normalized = String(status || '').toUpperCase();
    if (normalized === 'PASS') {
        return '<span class="badge badge-pass">PASS</span>';
    }
    if (normalized === 'FAIL') {
        return '<span class="badge badge-fail">FAIL</span>';
    }
    if (normalized === 'TODO') {
        return '<span class="badge badge-todo">SKIPPED</span>';
    }
    return '<span class="badge badge-abort">ABORT</span>';
}

function effectiveStatus(latest) {
    const raw = String((latest || {}).status || '').toUpperCase();
    if (raw === 'TODO') {
        return 'TODO';
    }
    if (raw === 'ABORT') {
        const durationMs = Number((latest || {}).durationMs || 0);
        const failureReason = toSafeText((latest || {}).failureReason || '');
        const failedStep = toSafeText((latest || {}).failedStep || '');
        // Legacy fixme/skip runs were recorded as ABORT with 0ms and no failure details.
        if (durationMs === 0 && !failureReason && !failedStep) {
            return 'TODO';
        }
    }
    return raw || 'TODO';
}

function loadStyledTestRunTotals(reportingRoot, fallback) {
    const reportDataPath = path.join(reportingRoot, 'Styling', 'src', 'app', 'data', 'reportData.ts');
    if (!fs.existsSync(reportDataPath)) {
        return fallback;
    }

    try {
        const raw = fs.readFileSync(reportDataPath, 'utf8');
        const marker = '"testRuns":';
        const markerIndex = raw.indexOf(marker);
        if (markerIndex === -1) {
            return fallback;
        }

        const start = raw.indexOf('{', markerIndex);
        if (start === -1) {
            return fallback;
        }

        let depth = 0;
        let end = -1;
        for (let i = start; i < raw.length; i += 1) {
            const ch = raw[i];
            if (ch === '{') {
                depth += 1;
            } else if (ch === '}') {
                depth -= 1;
                if (depth === 0) {
                    end = i;
                    break;
                }
            }
        }

        if (end === -1) {
            return fallback;
        }

        const testRunsObject = JSON.parse(raw.slice(start, end + 1));
        return {
            total: Number(testRunsObject.total),
            passed: Number(testRunsObject.passed),
            failed: Number(testRunsObject.failed),
            aborted: Number(testRunsObject.aborted),
            todo: Number(testRunsObject.todo),
        };
    } catch {
        return fallback;
    }
}

function loadLatestAggregatedPerformance(reportingRoot, reportEnvironment) {
    // Raw files are written by lib/utils/api-response-time.ts to Reporting/api-response-times/
    const rawFolder = path.join(reportingRoot, 'api-response-times');
    const env = String(reportEnvironment || '').toLowerCase();
    const requested = env ? path.join(rawFolder, `aggregated-${env}.json`) : null;
    const fallbackQa = path.join(rawFolder, 'aggregated-qa.json');
    const fallbackUat = path.join(rawFolder, 'aggregated-uat.json');
    const candidates = [requested, fallbackQa, fallbackUat].filter(Boolean);

    for (const candidate of candidates) {
        if (!fs.existsSync(candidate)) continue;
        try {
            const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));

            // Already pre-aggregated array (legacy format)
            if (Array.isArray(parsed)) return parsed;

            // Raw format written by api-response-time.ts:
            // { runId, thresholdMs, entries: [{ url, method, elapsedMs, thresholdMs, exceeded }] }
            if (parsed && Array.isArray(parsed.entries)) {
                return aggregateRawEntries(parsed.entries, parsed.thresholdMs || 1000);
            }
        } catch {
            // Ignore and try next candidate.
        }
    }

    return [];
}

function aggregateRawEntries(entries, globalThreshold) {
    // Group by endpoint key (method + normalised URL path)
    const map = new Map();
    for (const entry of entries) {
        const url = String(entry.url || '');
        // Strip query strings for grouping but keep method
        const urlPath = url.split('?')[0].replace(/\/\d{15,18}(?=\/|$)/g, '/{id}');
        const key = `${entry.method || 'GET'} ${urlPath}`;
        const threshold = Number(entry.thresholdMs || globalThreshold || 1000);
        const elapsed = Number(entry.elapsedMs || 0);

        if (!map.has(key)) {
            map.set(key, { endpoint: key, thresholdMs: threshold, values: [], exceedCount: 0 });
        }
        const group = map.get(key);
        group.values.push(elapsed);
        if (elapsed > threshold) group.exceedCount++;
    }

    return [...map.values()].map((group) => {
        const sorted = [...group.values].sort((a, b) => a - b);
        const avg = Math.round(sorted.reduce((s, v) => s + v, 0) / sorted.length);
        const p95Index = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
        return {
            endpoint: group.endpoint,
            avgMs: avg,
            p95Ms: sorted[p95Index],
            maxMs: sorted[sorted.length - 1],
            thresholdMs: group.thresholdMs,
            totalCalls: sorted.length,
            exceedCount: group.exceedCount,
        };
    });
}

function calculatePerformanceSummary(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const problematic = list.filter((item) => Number(item.exceedCount || 0) > 0 || Number(item.avgMs || 0) > Number(item.thresholdMs || 0));
    const normalizedProblematicEndpoints = new Set(
        problematic.map((item) => String(item.endpoint || '').trim()).filter(Boolean),
    );

    return {
        totalEndpoints: list.length,
        normalizedEndpointCount: normalizedProblematicEndpoints.size,
        problematicEndpoints: problematic.length,
        problematic,
    };
}

function renderPerformanceSection(summary, entries) {
    const list = Array.isArray(entries) ? entries : [];
    const problematicOnly = summary.problematic;

    const rows = problematicOnly
        .sort((left, right) => Number(right.avgMs || 0) - Number(left.avgMs || 0))
        .map((item) => {
            const avgMsValue = Number(item.avgMs || 0);
            const thresholdValue = Number(item.thresholdMs || 0);
            const exceedCountValue = Number(item.exceedCount || 0);
            const hasBreaches = exceedCountValue > 0;
            const isSlowAverage = avgMsValue > thresholdValue;
            const severityClass = hasBreaches ? 'perf-row-breach' : 'perf-row-warning';
            const endpoint = escapeHtml(item.endpoint || 'Unknown endpoint');
            const avgMs = escapeHtml(String(item.avgMs ?? 'N/A'));
            const p95Ms = escapeHtml(String(item.p95Ms ?? 'N/A'));
            const maxMs = escapeHtml(String(item.maxMs ?? 'N/A'));
            const thresholdMs = escapeHtml(String(item.thresholdMs ?? 'N/A'));
            const totalCalls = escapeHtml(String(item.totalCalls ?? 0));
            const exceedCount = escapeHtml(String(item.exceedCount ?? 0));
            return `
                <tr class="perf-row ${severityClass}">
                    <td><div class="test-name">${endpoint}</div></td>
                    <td class="${isSlowAverage ? 'perf-metric-hot' : ''}">${avgMs}ms</td>
                    <td>${p95Ms}ms</td>
                    <td>${maxMs}ms</td>
                    <td>${thresholdMs}ms</td>
                    <td>${totalCalls}</td>
                    <td><span class="perf-breach-pill ${hasBreaches ? 'perf-breach-pill--hot' : 'perf-breach-pill--warn'}">${exceedCount}</span></td>
                </tr>
            `;
        })
        .join('');

    return `
        <section id="performance-results" class="content-section">
            <h2 class="section-title">Performance Results</h2>
            <div class="cards-grid perf-cards-grid">
                <div class="card legend-card">
                    <h3>Legend</h3>
                    <div class="legend-groups">
                        <div class="legend-group">
                            <div class="legend-item">
                                <div class="legend-term">Avg</div>
                                <div class="legend-desc">Average response time across all calls</div>
                            </div>
                            <div class="legend-item">
                                <div class="legend-term">P95</div>
                                <div class="legend-desc">95% of calls completed within this time</div>
                            </div>
                            <div class="legend-item">
                                <div class="legend-term">Max</div>
                                <div class="legend-desc">Slowest recorded response time</div>
                            </div>
                        </div>
                        <div class="legend-group">
                            <div class="legend-item">
                                <div class="legend-term">Threshold</div>
                                <div class="legend-desc">Expected maximum acceptable response time</div>
                            </div>
                            <div class="legend-item">
                                <div class="legend-term">Calls</div>
                                <div class="legend-desc">Total number of API requests executed</div>
                            </div>
                            <div class="legend-item">
                                <div class="legend-term">Breaches</div>
                                <div class="legend-desc">Number of requests exceeding the threshold</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            ${list.length === 0
                ? '<div class="empty">No performance data found. Run tests that capture API response times.</div>'
                : rows
                    ? `<div class="table-wrap"><table class="performance-table"><thead><tr><th>Endpoint</th><th>Avg</th><th>P95</th><th>Max</th><th>Threshold</th><th>Calls</th><th>Breaches</th></tr></thead><tbody>${rows}</tbody></table></div>`
                    : '<div class="empty">No problematic endpoints found for this run.</div>'}
        </section>
    `;
}

function renderEpicSection(epic) {
    const specs = Array.isArray(epic.specs) ? epic.specs : [];
    const tests = specs.flatMap((spec) => (Array.isArray(spec.tests) ? spec.tests : []));

    const passCount = tests.filter((test) => effectiveStatus((test || {}).latest || {}) === 'PASS').length;
    const failCount = tests.filter((test) => effectiveStatus((test || {}).latest || {}) === 'FAIL').length;
    const abortCount = tests.filter((test) => effectiveStatus((test || {}).latest || {}) === 'ABORT').length;
    const todoCount = tests.filter((test) => effectiveStatus((test || {}).latest || {}) === 'TODO').length;

    const epicDisplay = String(epic.epic || 'No Epic').replace(/^DRMSC-\d+_/, '').replace(/_/g, ' ');

    const specMarkup = specs
        .map((spec) => {
            const specFile = escapeHtml(spec.specFile || 'unknown.spec.ts');
            const rows = (Array.isArray(spec.tests) ? spec.tests : [])
                .map((test, index) => {
                    const latest = test.latest || {};
                    const status = effectiveStatus(latest);
                    const failureReason = toSafeText(latest.failureReason || '').replace(/:\s*(Failed step:)/gi, ':\n$1');
                    const failedStep = toSafeText(latest.failedStep || '');
                    const failedStepLine = failedStep ? `Failed step: ${failedStep}` : '';
                    const failureReasonWithoutDuplicateStep = failedStepLine
                        ? failureReason
                            .split('\n')
                            .filter((line) => line.trim() !== failedStepLine)
                            .join('\n')
                            .trim()
                        : failureReason;
                    const failureContent = [
                        failedStepLine,
                        failureReasonWithoutDuplicateStep,
                    ].filter(Boolean).join('\n\n');
                    const failureInlineBlock =
                        status === 'FAIL' && failureContent
                            ? `<details class="error-inline"><summary>Show error</summary><pre>${escapeHtml(failureContent)}</pre></details>`
                            : '';

                    return `
                        <tr>
                            <td>
                                <div class="test-title-row">
                                    <div class="test-name"><span class="test-index">${index + 1}.</span> ${escapeHtml(test.testName || '(unnamed test)')}</div>
                                        ${failureInlineBlock}
                                    </div>
                            </td>
                            <td>${statusBadge(status)}</td>
                            <td>${escapeHtml(formatDateTime(latest.updatedAt))}</td>
                            <td>${escapeHtml(formatDuration(latest.durationMs))}</td>
                        </tr>
                    `;
                })
                .join('');

            return `
                <section class="spec-section">
                    <header>
                        <div class="spec-header-main">
                            <span class="spec-header-label">Spec File</span>
                            <code>${specFile}</code>
                        </div>
                        <span class="spec-test-count">${Array.isArray(spec.tests) ? spec.tests.length : 0} tests</span>
                    </header>
                    <div class="table-wrap">
                        <table class="tests-table">
                            <colgroup>
                                <col style="width:auto">
                                <col style="width:90px">
                                <col style="width:150px">
                                <col style="width:90px">
                            </colgroup>
                            <thead>
                                <tr>
                                    <th>Test Name</th>
                                    <th>Status</th>
                                    <th>Last Run</th>
                                    <th>Duration</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${rows || '<tr><td colspan="4">No tests found.</td></tr>'}
                            </tbody>
                        </table>
                    </div>
                </section>
            `;
        })
        .join('');

    return `
        <details class="epic-panel">
            <summary>
                <div class="summary-left">
                    <strong>${escapeHtml(epicDisplay)}</strong>
                    <span class="epic-key">${escapeHtml(epic.epic || 'No Epic')}</span>
                </div>
                <div class="summary-right">
                    <span class="pill pass">${passCount} passed</span>
                    <span class="pill fail">${failCount} failed</span>
                    <span class="pill abort">${abortCount} aborted</span>
                    <span class="pill todo">${todoCount} skipped</span>
                    <span class="pill total">${tests.length} total</span>
                </div>
            </summary>
            <div class="epic-content">
                ${specMarkup || '<p>No specs found.</p>'}
            </div>
        </details>
    `;
}

function generatePieChartSVG({passed, failed, aborted, todo, total}) {
    const size = 120;
    const r = (size - 12) / 2;
    const cx = size / 2;
    const cy = size / 2;
    const circumference = 2 * Math.PI * r;
    const safeTotal = Math.max(0, Number(total) || 0);

    if (safeTotal === 0) {
        return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
            <circle cx="${cx}" cy="${cy}" r="${r}" stroke="var(--border)" stroke-width="8" fill="none"/>
        </svg>`;
    }

    const safePassed = Math.max(0, Number(passed) || 0);
    const passPct = Math.round((safePassed / safeTotal) * 100);
    const passRatio = Math.max(0, Math.min(1, safePassed / safeTotal));
    const arcLength = passRatio * circumference;
    const dashArray = `${arcLength} ${Math.max(0, circumference - arcLength)}`;
    const dashOffset = circumference;

    let passColor = '#fb7185'; // rose up to 50%
    if (passPct > 50 && passPct <= 75) {
        passColor = '#fbbf24'; // amber 51-75%
    } else if (passPct > 75) {
        passColor = '#34d399'; // emerald above 75%
    }

    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform: rotate(-90deg)">
        <circle cx="${cx}" cy="${cy}" r="${r}" stroke="var(--border)" stroke-width="8" fill="none"/>
        <circle cx="${cx}" cy="${cy}" r="${r}" stroke="${passColor}" stroke-width="8" fill="none"
            stroke-dasharray="${dashArray}" stroke-dashoffset="${dashOffset}" stroke-linecap="round"/>
    </svg>`;
}

function calculateRunDuration(epics) {
    const specs = epics.flatMap(epic => Array.isArray(epic.specs) ? epic.specs : []);
    const tests = specs.flatMap(spec => Array.isArray(spec.tests) ? spec.tests : []);

    const durationMs = tests.reduce((sum, test) => {
        const latest = test && test.latest ? test.latest : {};
        const status = effectiveStatus(latest);
        const testDuration = Number(latest.durationMs) || 0;

        if (status === 'PASS' || status === 'FAIL' || status === 'ABORT') {
            return sum + Math.max(0, testDuration);
        }

        return sum;
    }, 0);

    if (durationMs <= 0) return '00:00:00';

    const totalSeconds = Math.floor(durationMs / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const hh = String(hours).padStart(2, '0');
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
}

function loadSharedReportStyles(reportingRoot) {
    const sharedStylesPath = path.join(reportingRoot, 'Styling', 'src', 'styles', 'report-shared.css');
    if (!fs.existsSync(sharedStylesPath)) {
        return '';
    }

    try {
        return fs.readFileSync(sharedStylesPath, 'utf8');
    } catch {
        return '';
    }
}

function generateStandaloneTestResultsReport(options = {}) {
    const workspaceRoot = options.workspaceRoot || path.resolve(__dirname, '..', '..');
    const reportingRoot = options.reportingRoot || path.resolve(__dirname, '..');
    const returnHtmlOnly = options.returnHtmlOnly === true;
    const reportsFolder = path.join(reportingRoot, 'reports');
    const latestPath = path.join(reportsFolder, 'latest-test-status.json');
    const outputPath = path.join(workspaceRoot, 'Test_Results.html');

    // Read metadata from environment
    const reportEnvironment = process.env.REPORT_ENVIRONMENT || 'qa';
    const reportBrowser = process.env.REPORT_BROWSER || process.env.PLAYWRIGHT_PROJECT || 'chromium';
    const reportTrigger = process.env.REPORT_TRIGGER || 'unknown';
    const reportScope = process.env.REPORT_SCOPE || 'all';
    const reportSelector = process.env.REPORT_SELECTOR || '';
    const scopeDisplay = reportSelector || reportScope;

    const fallback = {generatedAt: new Date().toISOString(), runId: 'N/A', epics: []};
    let parsed = fallback;

    if (fs.existsSync(latestPath)) {
        try {
            parsed = JSON.parse(fs.readFileSync(latestPath, 'utf8'));
        } catch {
            parsed = fallback;
        }
    }

    const epics = Array.isArray(parsed.epics) ? parsed.epics : [];
    const tests = epics.flatMap((epic) =>
        (Array.isArray(epic.specs) ? epic.specs : []).flatMap((spec) => (Array.isArray(spec.tests) ? spec.tests : [])),
    );

    const passed = tests.filter((test) => effectiveStatus((test || {}).latest || {}) === 'PASS').length;
    const failed = tests.filter((test) => effectiveStatus((test || {}).latest || {}) === 'FAIL').length;
    const aborted = tests.filter((test) => effectiveStatus((test || {}).latest || {}) === 'ABORT').length;
    const todoFromResults = tests.filter((test) => effectiveStatus((test || {}).latest || {}) === 'TODO').length;
    const executedTotal = passed + failed + aborted;

    const total = passed + failed + aborted + todoFromResults;
    const topPassed = passed;
    const topFailed = failed;
    const topAborted = aborted;
    const topTodo = todoFromResults;

    const passRate = total === 0 ? 0 : Math.round((topPassed / total) * 100);
    const failRate = total === 0 ? 0 : Math.round((topFailed / total) * 100);
    const abortRate = total === 0 ? 0 : Math.round((topAborted / total) * 100);
    const todoRate = total === 0 ? 0 : Math.max(0, 100 - passRate - failRate - abortRate);
    const resultsPassCount = topPassed;
    const resultsFailCount = topFailed;
    const resultsAbortedCount = topAborted;
    const resultsSkippedCount = topTodo;
    const resultsTotalCount = Math.max(0, resultsPassCount + resultsFailCount + resultsAbortedCount + resultsSkippedCount);
    const passBarPct = resultsTotalCount === 0 ? 0 : (resultsPassCount / resultsTotalCount) * 100;
    const failBarPct = resultsTotalCount === 0 ? 0 : (resultsFailCount / resultsTotalCount) * 100;
    const abortedBarPct = resultsTotalCount === 0 ? 0 : (resultsAbortedCount / resultsTotalCount) * 100;
    const skippedBarPct = resultsTotalCount === 0 ? 0 : Math.max(0, 100 - passBarPct - failBarPct - abortedBarPct);

    const runDuration = calculateRunDuration(epics);
    const pieChart = generatePieChartSVG({
        passed: topPassed,
        failed: topFailed,
        aborted: topAborted,
        todo: topTodo,
        total,
    });
    const performanceEntries = loadLatestAggregatedPerformance(reportingRoot, reportEnvironment);
    const performanceSummary = calculatePerformanceSummary(performanceEntries);
    const perfTotalEndpoints = performanceSummary.totalEndpoints || 0;
    const perfProblematicCount = performanceSummary.normalizedEndpointCount || 0;
    const perfHealthyCount = Math.max(0, perfTotalEndpoints - perfProblematicCount);
    const perfHealthyRate = perfTotalEndpoints > 0 ? Math.round((perfHealthyCount / perfTotalEndpoints) * 100) : 0;
    const performanceSection = renderPerformanceSection(performanceSummary, performanceEntries);
    const sharedStyles = loadSharedReportStyles(reportingRoot);

    const html = `<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Automation Execution Report</title>
    <style>
        ${sharedStyles}

        * { box-sizing: border-box; }
        body {
            margin: 0;
            background: #f9fafb;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            color: var(--text);
            line-height: 1.5;
        }

        .layout {
            min-height: 100vh;
            display: flex;
        }

        .side-nav {
            position: fixed;
            left: 0;
            top: 0;
            width: 64px;
            height: 100vh;
            background: #ffffff;
            border-right: 1px solid #f3f4f6;
            display: flex;
            flex-direction: column;
            align-items: center;
            padding: 24px 0;
            z-index: 40;
            gap: 8px;
        }

        .nav-logo {
            width: 32px;
            height: 32px;
            border-radius: 10px;
            background: #4f46e5;
            color: #fff;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 11px;
            font-weight: 700;
            margin-bottom: 18px;
        }

        .side-nav-buttons {
            display: flex;
            flex-direction: column;
            gap: 6px;
            flex: 1;
        }

        .side-nav button {
            width: 40px;
            height: 40px;
            border: none;
            border-radius: 12px;
            background: transparent;
            color: #9ca3af;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            position: relative;
        }

        .side-nav button:hover {
            background: #f9fafb;
            color: #374151;
        }

        .side-nav button.active {
            background: #eef2ff;
            color: #4f46e5;
        }

        .nav-btn.active::before {
            content: '';
            position: absolute;
            left: 0;
            top: 50%;
            transform: translateY(-50%);
            width: 2px;
            height: 20px;
            background: #4f46e5;
            border-radius: 0 2px 2px 0;
        }

        .nav-tooltip {
            position: absolute;
            left: 52px;
            top: 50%;
            transform: translateY(-50%);
            background: #111827;
            color: #fff;
            font-size: 11px;
            font-weight: 500;
            padding: 4px 8px;
            border-radius: 6px;
            white-space: nowrap;
            opacity: 0;
            pointer-events: none;
            transition: opacity 0.15s;
            z-index: 50;
        }

        .side-nav button:hover .nav-tooltip {
            opacity: 1;
        }

        .main-content {
            margin-left: 64px;
            width: calc(100% - 64px);
        }

        .container {
            max-width: 1152px;
            margin: 0 auto;
            padding: 32px 24px;
        }

        .header {
            margin-bottom: 32px;
        }

        .header-main {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 16px;
            flex-wrap: wrap;
        }

        .header-meta {
            display: flex;
            flex-direction: column;
            align-items: flex-end;
            gap: 6px;
            text-align: right;
        }

        h1 {
            margin: 0;
            font-size: 24px;
            font-weight: 700;
            color: #111827;
        }

        .header-meta-row {
            display: flex;
            align-items: center;
            gap: 6px;
            font-size: 12px;
            color: #9ca3af;
            line-height: 1;
        }

        .header-divider {
            margin-top: 24px;
            height: 1px;
            background: linear-gradient(to right, #c7d2fe, #ddd6fe, transparent);
        }

        .cards-grid {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 16px;
            margin-bottom: 32px;
            margin-top: 24px;
            align-items: stretch;
        }

        .perf-cards-grid {
            grid-template-columns: 1fr;
            margin-top: 0;
        }

        .legend-card {
            display: flex;
            flex-direction: column;
        }

        .legend-groups {
            display: flex;
            gap: 24px;
            flex: 1;
            margin-top: 12px;
        }

        .legend-group {
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 10px;
        }

        .legend-item {
            display: flex;
            align-items: center;
            gap: 10px;
        }

        .legend-term {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-width: 72px;
            padding: 2px 8px;
            border-radius: 6px;
            border: 1px solid #c7d2fe;
            background: #eef2ff;
            font-size: 11px;
            font-weight: 600;
            color: #4f46e5;
            white-space: nowrap;
            flex-shrink: 0;
        }

        .legend-desc {
            font-size: 13px;
            color: oklch(55.1% .027 264.364);
        }

        .perf-health-card {
            display: flex;
            flex-direction: column;
            align-items: center;
        }

        .perf-health-title {
            font-size: 12px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.1em;
            color: #9ca3af;
            margin: 0 0 16px;
            text-align: center;
        }

        .perf-health-boxes {
            display: flex;
            gap: 12px;
            justify-content: center;
            align-items: center;
            flex: 1;
        }

        .perf-health-box {
            width: 100px;
            height: 100px;
            border-radius: 12px;
            padding: 12px;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            text-align: center;
            gap: 4px;
        }

        .perf-health-box--healthy {
            background: #ecfdf5;
            color: #059669;
        }

        .perf-health-box--problematic {
            background: #fff1f2;
            color: #e11d48;
        }

        .perf-health-box--neutral {
            background: #eef2ff;
            color: #4f46e5;
        }

        .perf-health-box-value {
            font-size: 28px;
            font-weight: 700;
            line-height: 1;
        }

        .perf-health-box--healthy .perf-health-box-value { color: #047857; }
        .perf-health-box--problematic .perf-health-box-value { color: #be123c; }
        .perf-health-box--neutral .perf-health-box-value { color: #3730a3; }

        .perf-health-box-label {
            font-family: ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";
            font-size: 12px;
        }

        .perf-health-bar {
            display: flex;
            height: 8px;
            border-radius: 999px;
            overflow: hidden;
        }

        .perf-health-bar-fill--healthy {
            background: #34d399;
            border-radius: 999px 0 0 999px;
        }

        .perf-health-bar-fill--problematic {
            background: #fda4af;
            border-radius: 0 999px 999px 0;
        }

        .perf-health-rate {
            font-size: 11px;
            color: #9ca3af;
            margin: 8px 0 0;
        }

        .card {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 16px;
            box-shadow: var(--shadow);
            padding: 24px;
        }
        
        .card h3 {
            margin: 0 0 16px;
            font-size: 12px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.1em;
            color: var(--text-light);
            text-align: center;
        }

        .setup-card {
            display: flex;
            flex-direction: column;
            align-items: flex-start;
        }

        .setup-card h3 {
            width: 100%;
        }

        .setup-card .setup-item {
            display: flex;
            flex-direction: row;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            width: 100%;
            margin-bottom: 8px;
        }

        .setup-card .setup-item:first-of-type {
            margin-top: 12px;
        }
        
        .setup-card .setup-label {
            font-size: 10px;
            color: var(--text-light);
            text-transform: uppercase;
            letter-spacing: 0.05em;
            font-weight: 500;
            white-space: nowrap;
        }
        
        .setup-card .setup-value {
            font-family: ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";
            font-size: 12px;
            color: oklch(55.1% .027 264.364);
            font-weight: 700;
            text-align: right;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        
        .setup-card .setup-item:last-child {
            margin-bottom: 0;
        }
        
        .duration-card {
            display: flex;
            flex-direction: column;
            align-items: center;
            text-align: center;
        }

        .duration-card .duration-body {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 100%;
            flex: 1;
        }

        .duration-card .duration-value {
            font-size: 26px;
            font-weight: 700;
            color: var(--text);
        }
        
        .pass-rate-card {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 8px;
        }
        
        .pass-rate-card h3 {
            width: 100%;
        }

        .pass-rate-donut {
            position: relative;
            display: flex;
            align-items: center;
            justify-content: center;
        }

        .pass-rate-overlay {
            position: absolute;
            display: flex;
            flex-direction: column;
            align-items: center;
        }

        .pass-rate-pct {
            font-size: 28px;
            font-weight: 700;
            color: #111827;
        }
        
        .pass-rate-card svg {
            display: block;
        }
        
        .pass-rate-label {
            font-family: ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";
            font-size: 12px;
            color: oklch(55.1% .027 264.364);
        }
        
        .test-results-card {
            display: flex;
            flex-direction: column;
            justify-content: center;
        }

        .test-results-progress {
            display: flex;
            width: 100%;
            height: 9px;
            border-radius: 999px;
            overflow: hidden;
            background: #f3f4f6;
            margin-top: 10px;
            margin-bottom: 8px;
        }

        .test-results-progress-segment {
            height: 100%;
        }

        .test-results-progress-segment.pass { background: var(--pass); }
        .test-results-progress-segment.fail { background: var(--fail); }
        .test-results-progress-segment.aborted { background: var(--abort); }
        .test-results-progress-segment.skipped { background: var(--todo); }

        .test-results-card .test-results-item {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 6px 0;
            border-bottom: 1px solid var(--border);
            font-size: 13px;
        }

        .test-results-card .test-results-item:first-of-type {
            margin-top: 12px;
        }
        
        .test-results-card .test-results-item:last-child {
            border-bottom: none;
        }
        
        .test-results-item-label {
            display: flex;
            align-items: center;
            gap: 6px;
            font-family: ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";
            font-size: 14px;
            color: oklch(55.1% .027 264.364);
            font-weight: 400;
        }
        
        .test-results-item-value {
            font-weight: 600;
            color: var(--text);
        }
        
        .dot {
            width: 9px;
            height: 9px;
            border-radius: 50%;
            flex: 0 0 auto;
        }

        .section-title {
            font-size: 20px;
            font-weight: 600;
            color: var(--text);
            margin: 0 0 16px;
        }

        .epic-panel {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 12px;
            margin-bottom: 12px;
            overflow: hidden;
            box-shadow: var(--shadow);
        }

        .epic-panel summary {
            list-style: none;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 16px 18px;
            background: var(--surface);
        }

        .epic-panel summary::-webkit-details-marker { display: none; }

        .epic-panel[open] > summary {
            background: #f9fafb;
            border-bottom: 1px solid var(--border);
        }

        .summary-left { 
            display: flex; 
            align-items: baseline;
            gap: 8px;
            flex: 1;
            text-align: left;
            min-width: 0;
        }

        .summary-left strong {
            font-size: 14px;
            color: var(--text);
            white-space: nowrap;
        }

        .epic-key { 
            font-size: 12px; 
            color: var(--text-light);
            font-family: "SF Mono", Monaco, "Cascadia Code", "Roboto Mono", Consolas, "Courier New", monospace;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .summary-right { 
            display: flex; 
            align-items: center; 
            gap: 8px; 
            flex-wrap: wrap; 
            justify-content: flex-end;
        }

        .pill { 
            font-size: 11px; 
            padding: 4px 10px; 
            border-radius: 999px; 
            border: 1px solid transparent;
            font-weight: 500;
        }
        .pill.pass { color: #059669; background: #ecfdf5; border-color: #d1fae5; }
        .pill.fail { color: #e11d48; background: #fff1f2; border-color: #ffe4e6; }
        .pill.todo { color: #b45309; background: #fffbeb; border-color: #fef3c7; }
        .pill.abort { color: #6b7280; background: #f3f4f6; border-color: #d1d5db; }
        .pill.total { color: #4f46e5; background: #eef2ff; border-color: #c7d2fe; }

        .epic-content { 
            padding: 16px; 
            border-top: 1px solid var(--border); 
            background: #fafbfc;
        }

        .spec-section { 
            border: 1px solid var(--border); 
            border-radius: 10px; 
            margin-bottom: 18px; 
            background: var(--surface);
            overflow: hidden;
            box-shadow: 0 8px 24px rgba(15, 23, 42, 0.04);
            border-left: 4px solid #4f46e5;
        }

        .spec-section > header {
            padding: 14px 16px;
            border-bottom: 1px solid var(--border);
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            background: linear-gradient(90deg, #eef2ff 0%, #f8fafc 55%, #ffffff 100%);
        }

        .spec-header-main {
            display: flex;
            align-items: center;
            gap: 8px;
            min-width: 0;
        }

        .spec-header-label {
            font-size: 10px;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            color: #6366f1;
            font-weight: 700;
            flex-shrink: 0;
        }

        .spec-section > header code {
            font-size: 12px;
            color: #3730a3;
            background: #ffffff;
            border-color: #c7d2fe;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            max-width: min(72vw, 740px);
        }

        .spec-test-count {
            font-size: 12px;
            color: #4338ca;
            background: #e0e7ff;
            border: 1px solid #c7d2fe;
            border-radius: 999px;
            padding: 4px 10px;
            font-weight: 600;
            flex-shrink: 0;
        }

        code {
            background: #f3f4f6;
            border: 1px solid var(--border);
            border-radius: 6px;
            padding: 2px 6px;
            font-size: 12px;
            color: #4f46e5;
            font-family: "SF Mono", Monaco, "Cascadia Code", "Roboto Mono", Consolas, "Courier New", monospace;
        }

        .table-wrap { overflow-x: auto; }
        
        table { 
            width: 100%; 
            border-collapse: collapse; 
            font-size: 13px;
        }

        table.tests-table {
            table-layout: fixed;
        }

        table.tests-table td:first-child {
            overflow: visible;
        }
        
        th { 
            padding: 10px 12px; 
            border-bottom: 1px solid var(--border);
            text-align: left;
            font-size: 10px;
            color: var(--text-light);
            text-transform: uppercase;
            letter-spacing: 0.05em;
            font-weight: 600;
            background: #f9fafb;
        }
        
        td { 
            padding: 10px 12px; 
            border-bottom: 1px solid #f3f4f6;
            text-align: left;
            color: var(--text);
        }

        .spec-section tbody tr:nth-child(even) td {
            background: #fcfcff;
        }

        .performance-table tbody tr.perf-row-warning td {
            background: #fffbeb;
        }

        .performance-table tbody tr.perf-row-breach td {
            background: #fff1f2;
        }

        .performance-table tbody tr.perf-row-breach td:first-child {
            border-left: 3px solid #fb7185;
        }

        .performance-table .perf-metric-hot {
            color: #be123c;
            font-weight: 700;
        }

        .perf-breach-pill {
            display: inline-flex;
            min-width: 26px;
            justify-content: center;
            align-items: center;
            border-radius: 999px;
            padding: 2px 8px;
            font-size: 11px;
            font-weight: 700;
            border: 1px solid transparent;
        }

        .perf-breach-pill--hot {
            color: #be123c;
            background: #fff1f2;
            border-color: #ffe4e6;
        }

        .perf-breach-pill--warn {
            color: #b45309;
            background: #fffbeb;
            border-color: #fef3c7;
        }

        .test-name {
            font-weight: 500;
            line-height: 1.4;
            min-width: 0;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .test-title-row {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto;
            column-gap: 10px;
            align-items: center;
            min-width: 0;
        }

        .test-index {
            color: #6366f1;
            font-weight: 700;
            margin-right: 4px;
        }

        .badge {
            display: inline-flex;
            border-radius: 999px;
            padding: 3px 10px;
            font-size: 11px;
            font-weight: 600;
            letter-spacing: 0.04em;
            border: 1px solid transparent;
        }
        .badge-pass { color: #059669; background: #ecfdf5; border-color: #d1fae5; }
        .badge-fail { color: #e11d48; background: #fff1f2; border-color: #ffe4e6; }
        .badge-todo { color: #b45309; background: #fffbeb; border-color: #fef3c7; }
        .badge-abort { color: #4b5563; background: #f3f4f6; border-color: #d1d5db; }

        .error-inline {
            margin: 0;
            display: contents;
        }
        .error-inline summary {
            display: inline-flex;
            align-items: center;
            flex: 0 0 auto;
            font-size: 12px;
            color: #e11d48;
            cursor: pointer;
            font-weight: 600;
            white-space: nowrap;
        }
        .error-inline pre {
            grid-column: 1 / -1;
            max-height: 0;
            opacity: 0;
            overflow: hidden;
            margin: 0;
            padding: 0 10px;
            overflow-y: auto;
            white-space: pre-wrap;
            word-wrap: break-word;
            border: 1px solid #ffe4e6;
            background: #fff1f2;
            color: #be123c;
            border-radius: 8px;
            font-size: 11px;
            line-height: 1.5;
            font-family: "SF Mono", Monaco, "Cascadia Code", "Roboto Mono", Consolas, "Courier New", monospace;
            transition: max-height 220ms ease, opacity 180ms ease, margin-top 220ms ease, padding 220ms ease;
        }
        .error-inline[open] pre {
            max-height: 320px;
            opacity: 1;
            margin-top: 8px;
            padding: 10px;
        }
        
        .failed-step {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            margin-top: 8px;
            font-size: 12px;
            color: #b45309;
            background: #fffbeb;
            border: 1px solid #fef3c7;
            border-radius: 6px;
            padding: 5px 10px;
        }

        .failed-step-label {
            font-weight: 600;
            color: #b45309;
        }

        .error-block summary { 
            font-size: 12px; 
            color: #e11d48; 
            cursor: pointer;
            font-weight: 500;
        }
        
        .error-block pre {
            margin: 8px 0 0;
            white-space: pre-wrap;
            word-wrap: break-word;
            border: 1px solid #ffe4e6;
            background: #fff1f2;
            color: #be123c;
            border-radius: 8px;
            padding: 10px;
            font-size: 11px;
            line-height: 1.5;
            font-family: "SF Mono", Monaco, "Cascadia Code", "Roboto Mono", Consolas, "Courier New", monospace;
        }

        .empty {
            padding: 32px 24px;
            text-align: center;
            font-size: 14px;
            color: var(--text-light);
            background: #fafbfc;
            border: 1px dashed var(--border);
            border-radius: 12px;
        }

        @media (max-width: 1400px) {
            .cards-grid {
                grid-template-columns: repeat(3, 1fr);
            }
            .perf-cards-grid {
                grid-template-columns: repeat(2, 1fr);
            }
        }
        
        @media (max-width: 768px) {
            .side-nav {
                display: none;
            }
            .main-content {
                margin-left: 0;
                width: 100%;
            }
            .cards-grid {
                grid-template-columns: 1fr;
            }
            .perf-cards-grid {
                grid-template-columns: 1fr;
            }
            .summary-right { justify-content: flex-start; }
            .epic-panel summary { flex-direction: column; align-items: flex-start; }
            .header-meta {
                align-items: flex-start;
                text-align: left;
            }
        }
    </style>
</head>
<body>
    <div class="layout">
        <nav class="side-nav" aria-label="Section Navigation">
            <div class="nav-logo">AER</div>
            <div class="side-nav-buttons">
                <button class="nav-btn active" data-scroll-target="overview" title="Overview">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
                    <span class="nav-tooltip">Overview</span>
                </button>
                <button class="nav-btn" data-scroll-target="test-results" title="Test Results">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><rect x="7" y="13" width="3" height="5" rx="0.5"/><rect x="12" y="9" width="3" height="9" rx="0.5"/><rect x="17" y="6" width="3" height="12" rx="0.5"/></svg>
                    <span class="nav-tooltip">Test Results</span>
                </button>
                <button class="nav-btn" data-scroll-target="performance-results" title="Performance Results">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>
                    <span class="nav-tooltip">Performance Results</span>
                </button>
            </div>
            <button id="back-to-top" title="Back to top">
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>
                <span class="nav-tooltip">Back to top</span>
            </button>
        </nav>

        <main class="main-content">
    <div class="container">
        <header class="header">
            <div class="header-main">
                <h1>Automation Execution Report</h1>
                <div class="header-meta">
                    <div class="header-meta-row">
                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/></svg>
                        <span>Generated on ${escapeHtml(formatDate(parsed.generatedAt))}</span>
                    </div>
                    <div class="header-meta-row">
                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
                        <span>at ${escapeHtml(formatTime(parsed.generatedAt))}</span>
                    </div>
                </div>
            </div>
            <div class="header-divider"></div>
        </header>

        <section id="overview" class="cards-grid">
            <div class="card setup-card">
                <h3>Setup and Duration</h3>
                <div class="setup-item">
                    <div class="setup-label">Environment</div>
                    <div class="setup-value">${escapeHtml(reportEnvironment.toUpperCase())}</div>
                </div>
                <div class="setup-item">
                    <div class="setup-label">Browser</div>
                    <div class="setup-value">${escapeHtml(reportBrowser)}</div>
                </div>
                <div class="setup-item">
                    <div class="setup-label">Scope</div>
                    <div class="setup-value">${escapeHtml(scopeDisplay || 'All Tests')}</div>
                </div>
                <div class="setup-item">
                    <div class="setup-label">Trigger</div>
                    <div class="setup-value">${escapeHtml(reportTrigger)}</div>
                </div>
                <div class="setup-item">
                    <div class="setup-label">Run Duration</div>
                    <div class="setup-value">${escapeHtml(runDuration)}</div>
                </div>
            </div>

            <div class="card pass-rate-card">
                <h3>Pass Rate</h3>
                <div class="pass-rate-donut">
                    ${pieChart}
                    <div class="pass-rate-overlay">
                        <span class="pass-rate-pct">${passRate}%</span>
                    </div>
                </div>
                <div class="pass-rate-label">of tests passed</div>
            </div>

            <div class="card test-results-card">
                <h3>Test Results</h3>
                <div class="test-results-progress" aria-label="Test status distribution">
                    <span class="test-results-progress-segment pass" style="width:${passBarPct}%;"></span>
                    <span class="test-results-progress-segment fail" style="width:${failBarPct}%;"></span>
                    <span class="test-results-progress-segment aborted" style="width:${abortedBarPct}%;"></span>
                    <span class="test-results-progress-segment skipped" style="width:${skippedBarPct}%;"></span>
                </div>
                <div class="test-results-item">
                    <div class="test-results-item-label"><span class="dot" style="background: var(--pass)"></span>Pass</div>
                    <div class="test-results-item-value">${resultsPassCount.toLocaleString()}</div>
                </div>
                <div class="test-results-item">
                    <div class="test-results-item-label"><span class="dot" style="background: var(--fail)"></span>Fail</div>
                    <div class="test-results-item-value">${resultsFailCount.toLocaleString()}</div>
                </div>
                <div class="test-results-item">
                    <div class="test-results-item-label"><span class="dot" style="background: var(--abort)"></span>Aborted</div>
                    <div class="test-results-item-value">${resultsAbortedCount.toLocaleString()}</div>
                </div>
                <div class="test-results-item">
                    <div class="test-results-item-label"><span class="dot" style="background: var(--todo)"></span>Skipped</div>
                    <div class="test-results-item-value">${resultsSkippedCount.toLocaleString()}</div>
                </div>
            </div>

            <div class="card perf-health-card">
                <p class="perf-health-title">Performance</p>
                <div class="perf-health-boxes">
                    <div class="perf-health-box perf-health-box--problematic">
                        <span class="perf-health-box-value">${perfProblematicCount}</span>
                        <span class="perf-health-box-label">Problematic</span>
                    </div>
                    <div class="perf-health-box perf-health-box--neutral">
                        <span class="perf-health-box-value">${perfTotalEndpoints}</span>
                        <span class="perf-health-box-label">Endpoints</span>
                    </div>
                </div>
            </div>
        </section>

        <section id="test-results" class="content-section">
            <h2 class="section-title">Detailed Test Results</h2>
            ${epics.length === 0 ? '<div class="empty">No test results found. Run Playwright to populate Reporting/reports/latest-test-status.json.</div>' : epics.map(renderEpicSection).join('')}
        </section>

        ${performanceSection}
    </div>
        </main>
    </div>
    <script>
        (function () {
            const navButtons = Array.from(document.querySelectorAll('.nav-btn'));
            const topButton = document.getElementById('back-to-top');

            function scrollToSection(targetId) {
                const target = document.getElementById(targetId);
                if (target) {
                    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            }

            navButtons.forEach((button) => {
                button.addEventListener('click', () => {
                    const targetId = button.getAttribute('data-scroll-target');
                    if (targetId) {
                        if (targetId === 'overview') {
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                        } else {
                            scrollToSection(targetId);
                        }
                    }
                    navButtons.forEach((b) => b.classList.remove('active'));
                    button.classList.add('active');
                });
            });

            if (topButton) {
                topButton.addEventListener('click', () => {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                });
            }
        })();
    </script>
</body>
</html>`;

    if (returnHtmlOnly) {
        return html;
    }

    fs.writeFileSync(outputPath, html, 'utf8');
    console.log('Test Results report:', outputPath);
    return outputPath;
}

if (require.main === module) {
    generateStandaloneTestResultsReport();
}

module.exports = {
    generateStandaloneTestResultsReport,
};
