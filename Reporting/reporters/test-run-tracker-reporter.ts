import type {
    FullConfig,
    FullResult,
    Reporter,
    Suite,
    TestCase,
    TestResult,
} from '@playwright/test/reporter';
import fs from 'fs';
import path from 'path';

type LatestStatus = 'PASS' | 'FAIL' | 'ABORT' | 'TODO';

interface ReporterOptions {
    latestOutputPath?: string;
    historyDirectory?: string;
    persistHistory?: boolean;
}

interface LatestRunRecord {
    status: LatestStatus;
    failureReason: string;
    failedStep?: string;
    updatedAt: string;
    runId: string;
    durationMs: number;
}

interface LatestTestRecord {
    testName: string;
    latest: LatestRunRecord;
}

interface LatestSpecRecord {
    specFile: string;
    tests: LatestTestRecord[];
}

interface LatestEpicRecord {
    epic: string;
    specs: LatestSpecRecord[];
}

interface LatestSnapshot {
    generatedAt: string;
    runId: string;
    epics: LatestEpicRecord[];
}

interface HistoryRunRecord {
    status: LatestStatus;
    failureReason: string;
    failedStep?: string;
    executedAt: string;
    runId: string;
    durationMs: number;
}

interface HistoryTestRecord {
    testName: string;
    runs: HistoryRunRecord[];
}

interface HistorySpecRecord {
    specFile: string;
    tests: HistoryTestRecord[];
}

interface HistoryEpicRecord {
    epic: string;
    specs: HistorySpecRecord[];
}

interface HistorySnapshot {
    month: string;
    generatedAt: string;
    epics: HistoryEpicRecord[];
}

interface TestUpdate {
    key: string;
    specFile: string;
    testName: string;
    fullTitle: string;
    project: string;
    durationMs: number;
    status: LatestStatus;
    failureReason: string;
    failedStep: string;
}

interface ParsedSpecInfo {
    epic: string;
    specName: string;
}

function toIsoTimestamp(date: Date): string {
    return date.toISOString();
}

function monthKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
}

function statusFromResult(result: TestResult): LatestStatus {
    if (result.status === 'passed') {
        return 'PASS';
    }

    if (result.status === 'failed' || result.status === 'timedOut') {
        return 'FAIL';
    }

    if (result.status === 'skipped') {
        // fixme/skip are intentionally not executed
        return 'TODO';
    }

    return 'ABORT';
}

function normalizeFailureReason(raw: string): string {
    const withoutAnsi = String(raw || '').replace(/\u001b\[[0-9;]*m/g, '').trim();
    if (!withoutAnsi) {
        return '';
    }

    const withFailedStepOnNewLine = withoutAnsi.replace(/:\s*(Failed step:)/gi, ':\n$1');

    // Keep full timeout diagnostics so we preserve the exact action/context
    // (e.g. locator.click, waiting for locator, call log, etc.).
    if (/TimeoutError|timed out|Timeout\s+\d+ms\s+exceeded/i.test(withFailedStepOnNewLine)) {
        return withFailedStepOnNewLine;
    }

    const lines = withFailedStepOnNewLine
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

    const headline = lines[0] || withFailedStepOnNewLine;
    const diagnosticLines = lines.filter(
        (line) =>
            /^Locator:/i.test(line) ||
            /^Expected:/i.test(line) ||
            /^Received:/i.test(line) ||
            /^Timeout:/i.test(line) ||
            /^Call log:/i.test(line) ||
            /waiting for locator\(/i.test(line) ||
            /locator\([^)]*\)/i.test(line),
    );

    if (diagnosticLines.length > 0) {
        return [headline, ...diagnosticLines.filter((line, index, all) => all.indexOf(line) === index)].join('\n');
    }

    const callLogIndex = withFailedStepOnNewLine.search(/\n\s*Call log:/i);
    if (callLogIndex >= 0) {
        return withFailedStepOnNewLine.slice(0, callLogIndex).trim();
    }

    return withFailedStepOnNewLine;
}

function failureReasonFromResult(result: TestResult): string {
    if (result.status !== 'failed' && result.status !== 'timedOut') {
        return '';
    }

    if (!result.error) {
        return result.status === 'timedOut'
            ? 'Test timed out without a captured error.'
            : 'Test failed without a captured error.';
    }

    const message = String(result.error.message || '').trim();
    const stack = String(result.error.stack || '').trim();

    if (message) {
        return normalizeFailureReason(message);
    }

    if (stack) {
        const firstLine = stack.split('\n').map((line) => line.trim()).filter(Boolean)[0] || stack;
        return normalizeFailureReason(firstLine);
    }

    return 'Test failed with unknown reason.';
}

function findErroredStep(steps: TestResult['steps']): {title: string; category: string} | null {
    for (const step of steps) {
        const nested = findErroredStep(step.steps || []);
        if (nested) {
            return nested;
        }

        if (step.error) {
            return {
                title: String(step.title || '').trim(),
                category: String(step.category || '').trim(),
            };
        }
    }

    return null;
}

function normalizeFailedStepTitle(title: string, category: string): string {
    const normalizedTitle = String(title || '').trim();
    const normalizedCategory = String(category || '').trim();

    if (normalizedCategory === 'test.step' && normalizedTitle) {
        return normalizedTitle;
    }

    if (/before/i.test(normalizedTitle)) {
        return 'BeforeEach setup';
    }

    if (/after/i.test(normalizedTitle)) {
        return 'AfterEach cleanup';
    }

    if (/hook/i.test(normalizedCategory) && normalizedTitle) {
        return normalizedTitle;
    }

    return normalizedTitle;
}

function failedStepFromErrorMessage(result: TestResult): string {
    const message = String(result.error?.message || '').trim();
    if (!message) {
        return '';
    }

    const failedStepMatch = message.match(/Failed step:\s*([^\n\r]+)/i);
    if (failedStepMatch?.[1]) {
        return failedStepMatch[1].trim();
    }

    const firstLine = message
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)[0];

    return String(firstLine || '')
        .replace(/^Error:\s*/i, '')
        .replace(/^TimeoutError:\s*/i, '')
        .trim();
}

function failedStepFromResult(result: TestResult): string {
    if (result.status !== 'failed' && result.status !== 'timedOut') {
        return '';
    }

    const erroredStep = findErroredStep(result.steps);
    if (erroredStep) {
        const normalized = normalizeFailedStepTitle(erroredStep.title, erroredStep.category);
        if (normalized) {
            return normalized;
        }
    }

    const fromMessage = failedStepFromErrorMessage(result);
    if (fromMessage) {
        return fromMessage;
    }

    return 'Unknown failure point';
}

function normalizeSpecPath(filePath: string): string {
    return filePath.split(path.sep).join('/');
}

function parseSpecInfo(filePath: string): ParsedSpecInfo {
    const normalized = normalizeSpecPath(filePath);
    const segments = normalized.split('/').filter(Boolean);
    const testsIndex = segments.lastIndexOf('tests');

    const epic = testsIndex >= 0 && segments[testsIndex + 1] ? segments[testsIndex + 1] : 'No Epic';
    const specName = path.posix.basename(normalized) || normalized;

    return {
        epic,
        specName,
    };
}

function ensureDirectory(dirPath: string): void {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, {recursive: true});
    }
}

function readJsonOrDefault<T>(filePath: string, fallback: T): T {
    try {
        if (!fs.existsSync(filePath)) {
            return fallback;
        }

        const raw = fs.readFileSync(filePath, 'utf8');
        if (!raw.trim()) {
            return fallback;
        }

        return JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
}

function writeJson(filePath: string, payload: unknown): void {
    ensureDirectory(path.dirname(filePath));
    fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function upsertLatestSnapshot(
    existing: LatestSnapshot,
    updates: TestUpdate[],
    runId: string,
    executedAt: string,
): LatestSnapshot {
    const epicMap = new Map<string, Map<string, Map<string, LatestTestRecord>>>();

    const upsertExistingRecord = (epicName: string, specName: string, testName: string, latest: LatestRunRecord) => {
        const specMap = epicMap.get(epicName) || new Map<string, Map<string, LatestTestRecord>>();
        const testMap = specMap.get(specName) || new Map<string, LatestTestRecord>();

        testMap.set(testName, {
            testName,
            latest,
        });

        specMap.set(specName, testMap);
        epicMap.set(epicName, specMap);
    };

    const existingEpics = Array.isArray((existing as {epics?: unknown[]}).epics)
        ? ((existing as {epics?: unknown[]}).epics as Array<{epic?: string; specs?: Array<{specFile?: string; tests?: Array<{testName?: string; latest?: LatestRunRecord}>}>}>)
        : [];

    if (existingEpics.length > 0) {
        for (const epic of existingEpics) {
            const epicName = String(epic.epic || 'No Epic');
            for (const spec of epic.specs || []) {
                const specName = String(spec.specFile || 'unknown.spec.ts');
                for (const test of spec.tests || []) {
                    const testName = String(test.testName || '(unnamed test)');
                    const latest = test.latest;
                    if (latest) {
                        upsertExistingRecord(epicName, specName, testName, {
                            status: latest.status,
                            failureReason: normalizeFailureReason(latest.failureReason),
                            updatedAt: latest.updatedAt,
                            runId: latest.runId,
                            durationMs: latest.durationMs,
                        });
                    }
                }
            }
        }
    } else {
        const legacySpecs = Array.isArray((existing as {specs?: unknown[]}).specs)
            ? ((existing as {specs?: unknown[]}).specs as Array<{specFile?: string; tests?: Array<{testName?: string; latest?: LatestRunRecord & {project?: string}; key?: string}>}>)
            : [];

        for (const spec of legacySpecs) {
            const specFilePath = String(spec.specFile || '');
            const info = parseSpecInfo(specFilePath);
            for (const test of spec.tests || []) {
                const testName = String(test.testName || '(unnamed test)');
                const latest = test.latest;
                if (latest) {
                    upsertExistingRecord(info.epic, info.specName, testName, {
                        status: latest.status,
                        failureReason: normalizeFailureReason(latest.failureReason),
                        updatedAt: latest.updatedAt,
                        runId: latest.runId,
                        durationMs: latest.durationMs,
                    });
                }
            }
        }
    }

    for (const update of updates) {
        const info = parseSpecInfo(update.specFile);
        const specMap = epicMap.get(info.epic) || new Map<string, Map<string, LatestTestRecord>>();
        const testMap = specMap.get(info.specName) || new Map<string, LatestTestRecord>();

        testMap.set(update.testName, {
            testName: update.testName,
            latest: {
                status: update.status,
                failureReason: normalizeFailureReason(update.failureReason),
                failedStep: update.failedStep || '',
                updatedAt: executedAt,
                runId,
                durationMs: update.durationMs,
            },
        });

        specMap.set(info.specName, testMap);
        epicMap.set(info.epic, specMap);
    }

    const epics: LatestEpicRecord[] = [...epicMap.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([epic, specsMap]) => ({
            epic,
            specs: [...specsMap.entries()]
                .sort(([left], [right]) => left.localeCompare(right))
                .map(([specFile, testsMap]) => ({
                    specFile,
                    tests: [...testsMap.values()].sort((left, right) => left.testName.localeCompare(right.testName)),
                })),
        }));

    return {
        generatedAt: executedAt,
        runId,
        epics,
    };
}

function upsertHistorySnapshot(
    existing: HistorySnapshot,
    updates: TestUpdate[],
    runId: string,
    executedAt: string,
    currentMonth: string,
): HistorySnapshot {
    const epicMap = new Map<string, Map<string, Map<string, HistoryTestRecord>>>();

    const upsertExistingRecord = (epicName: string, specName: string, testName: string, runs: HistoryRunRecord[]) => {
        const specMap = epicMap.get(epicName) || new Map<string, Map<string, HistoryTestRecord>>();
        const testMap = specMap.get(specName) || new Map<string, HistoryTestRecord>();

        testMap.set(testName, {
            testName,
            runs: Array.isArray(runs) ? runs : [],
        });

        specMap.set(specName, testMap);
        epicMap.set(epicName, specMap);
    };

    const existingEpics = Array.isArray((existing as {epics?: unknown[]}).epics)
        ? ((existing as {epics?: unknown[]}).epics as Array<{epic?: string; specs?: Array<{specFile?: string; tests?: Array<{testName?: string; runs?: HistoryRunRecord[]}>}>}>)
        : [];

    if (existingEpics.length > 0) {
        for (const epic of existingEpics) {
            const epicName = String(epic.epic || 'No Epic');
            for (const spec of epic.specs || []) {
                const specName = String(spec.specFile || 'unknown.spec.ts');
                for (const test of spec.tests || []) {
                    const testName = String(test.testName || '(unnamed test)');
                    const normalizedRuns = Array.isArray(test.runs)
                        ? test.runs.map((run) => ({
                              status: run.status,
                              failureReason: normalizeFailureReason(run.failureReason),
                              executedAt: run.executedAt,
                              runId: run.runId,
                              durationMs: run.durationMs,
                          }))
                        : [];
                    upsertExistingRecord(epicName, specName, testName, normalizedRuns);
                }
            }
        }
    } else {
        const legacySpecs = Array.isArray((existing as {specs?: unknown[]}).specs)
            ? ((existing as {specs?: unknown[]}).specs as Array<{specFile?: string; tests?: Array<{testName?: string; runs?: Array<HistoryRunRecord & {project?: string}>}>}>)
            : [];

        for (const spec of legacySpecs) {
            const specFilePath = String(spec.specFile || '');
            const info = parseSpecInfo(specFilePath);
            for (const test of spec.tests || []) {
                const testName = String(test.testName || '(unnamed test)');
                const legacyRuns = Array.isArray(test.runs) ? test.runs : [];
                const normalizedRuns = legacyRuns.map((run) => ({
                    status: run.status,
                    failureReason: normalizeFailureReason(run.failureReason),
                    executedAt: run.executedAt,
                    runId: run.runId,
                    durationMs: run.durationMs,
                }));
                upsertExistingRecord(info.epic, info.specName, testName, normalizedRuns);
            }
        }
    }

    for (const update of updates) {
        const info = parseSpecInfo(update.specFile);
        const specMap = epicMap.get(info.epic) || new Map<string, Map<string, HistoryTestRecord>>();
        const testMap = specMap.get(info.specName) || new Map<string, HistoryTestRecord>();
        const existingTest = testMap.get(update.testName);

        const newRun: HistoryRunRecord = {
            status: update.status,
            failureReason: normalizeFailureReason(update.failureReason),
            failedStep: update.failedStep || '',
            executedAt,
            runId,
            durationMs: update.durationMs,
        };

        if (existingTest) {
            existingTest.runs.push(newRun);
            testMap.set(update.testName, existingTest);
        } else {
            testMap.set(update.testName, {
                testName: update.testName,
                runs: [newRun],
            });
        }

        specMap.set(info.specName, testMap);
        epicMap.set(info.epic, specMap);
    }

    const epics: HistoryEpicRecord[] = [...epicMap.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([epic, specsMap]) => ({
            epic,
            specs: [...specsMap.entries()]
                .sort(([left], [right]) => left.localeCompare(right))
                .map(([specFile, testsMap]) => ({
                    specFile,
                    tests: [...testsMap.values()].sort((left, right) => left.testName.localeCompare(right.testName)),
                })),
        }));

    return {
        month: currentMonth,
        generatedAt: executedAt,
        epics,
    };
}

class TestRunTrackerReporter implements Reporter {
    private readonly latestOutputPath: string;
    private readonly historyDirectory: string;
    private readonly persistHistory: boolean;
    private readonly updates: TestUpdate[] = [];
    private runId: string;
    private currentEpic: string;
    private currentSpec: string;

    constructor(options: ReporterOptions = {}) {
        this.latestOutputPath = options.latestOutputPath || path.resolve(process.cwd(), 'Reporting/reports/latest-test-status.json');
        this.historyDirectory = options.historyDirectory || path.resolve(process.cwd(), 'Reporting/reports/test-run-history');
        this.persistHistory = options.persistHistory === true;
        this.runId = '';
        this.currentEpic = '';
        this.currentSpec = '';
    }

    onBegin(_config: FullConfig, _suite: Suite): void {
        this.updates.length = 0;
        this.runId = `run-${Date.now()}`;
        this.currentEpic = '';
        this.currentSpec = '';
    }

    onTestBegin(test: TestCase, _result: TestResult): void {
        const file = normalizeSpecPath(test.location.file);
        const info = parseSpecInfo(file);
        const testName = String(test.title || '').trim() || '(unnamed test)';

        if (this.currentEpic !== info.epic) {
            console.log(`${info.epic}`);
            this.currentEpic = info.epic;
            this.currentSpec = '';
        }

        if (this.currentSpec !== info.specName) {
            console.log(`  ${info.specName}`);
            this.currentSpec = info.specName;
        }

        const isSkipped =
            test.expectedStatus === 'skipped' ||
            test.annotations.some((a) => a.type === 'fixme' || a.type === 'skip');
        if (isSkipped) {
            console.log(`    ${testName} [SKIPPED]`);
            return;
        }

        console.log(`    ${testName}`);
    }

    onTestEnd(test: TestCase, result: TestResult): void {
        const file = normalizeSpecPath(test.location.file);
        const project = String(test.parent.project()?.name || 'default');
        const testName = String(test.title || '').trim() || '(unnamed test)';
        const titlePath = test.titlePath().slice(1);
        const fullTitle = titlePath.join(' > ');
        const key = `${project}::${file}::${fullTitle}`;

        this.updates.push({
            key,
            specFile: file,
            testName,
            fullTitle,
            project,
            durationMs: result.duration,
            status: statusFromResult(result),
            failureReason: failureReasonFromResult(result),
            failedStep: failedStepFromResult(result),
        });
    }

    onEnd(_result: FullResult): void {
        const now = new Date();
        const executedAt = toIsoTimestamp(now);

        const latestFallback: LatestSnapshot = {
            generatedAt: executedAt,
            runId: this.runId,
            epics: [],
        };

        const existingLatest = readJsonOrDefault<LatestSnapshot>(this.latestOutputPath, latestFallback);
        const latest = upsertLatestSnapshot(existingLatest, this.updates, this.runId, executedAt);

        writeJson(this.latestOutputPath, latest);

        if (this.persistHistory) {
            const month = monthKey(now);
            const monthlyHistoryPath = path.join(this.historyDirectory, `${month}.json`);
            const historyFallback: HistorySnapshot = {
                month,
                generatedAt: executedAt,
                epics: [],
            };
            const existingHistory = readJsonOrDefault<HistorySnapshot>(monthlyHistoryPath, historyFallback);
            const history = upsertHistorySnapshot(existingHistory, this.updates, this.runId, executedAt, month);
            writeJson(monthlyHistoryPath, history);
        }
    }
}

export default TestRunTrackerReporter;
