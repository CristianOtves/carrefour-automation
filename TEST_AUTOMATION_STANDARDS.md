# Quick Rule Index

RULE-001: DRY principle
RULE-002: Single responsibility
RULE-003: Explicit over implicit
RULE-004: Actionable error messages
RULE-005: Normalize at boundary
RULE-006: Reuse normalization helpers
RULE-007: Keep evaluate minimal
RULE-008: Locator assertions first, poll for non-locator async
RULE-009: Keep poll predicates cheap
RULE-010: Lazy init expensive resources
RULE-011: Mandatory resource cleanup
RULE-012: Shared config for constants
RULE-013: One logical outcome per step
RULE-014: Use typed fixtures
RULE-015: Sparse high-signal logging
RULE-016: Boundary-safe text matching
RULE-017: Avoid title as primary anchor
RULE-018: Regex-based UI text assertions
RULE-019: Strict predicate sets when contract-defined
RULE-020: Scope selectors to containers
RULE-021: Prefer assertion APIs over isVisible/count
RULE-022: Cache frameLocator, not Frame
RULE-023: Selector priority ladder
RULE-024: Deterministic behavior only
RULE-025: Test data ownership
RULE-026: Parallel safety
RULE-027: Retries last resort
RULE-028: Explicit action vs assertion methods
RULE-029: Business logic outside page objects
RULE-030: CI-friendly design
RULE-031: Observability on failure only
RULE-032: Clear abstraction layers
RULE-033: Handle Lightning re-renders safely
RULE-034: Always assert toast outcomes
RULE-035: Console app tab awareness
RULE-036: Avoid dynamic Salesforce IDs
RULE-037: Stable record navigation
RULE-038: Guard against silent iframe reloads
RULE-039: Avoid SLDS utility class anchoring
RULE-040: Control org time dependencies
RULE-041: Avoid networkidle for readiness
RULE-042: Defensive handling of virtualized lists

## Rule Schema

Each rule follows this structure:

- Rule ID: Stable identifier for enforcement and suppression.
- Priority: `P0` (must-fix), `P1` (high), `P2` (medium), `P3` (nice-to-have).
- Context: Where rule applies (`tests`gie, `src/pages`, `src/requests`, `src/config`, `fixtures`, `all`).
- DO: Required behavior.
- DON'T: Disallowed behavior.
- Detection Patterns: Heuristics for static detection (text/AST/regex-style patterns).
- Transform Example: Before/after code shape.

## Priority Definitions

- `P0`: Reliability/safety violations that can create false positives, flaky runs, or hidden failures.
- `P1`: Strong maintainability and architecture rules that prevent regressions.
- `P2`: Performance/clarity optimizations with medium impact.
- `P3`: Optional consistency improvements.

## Rules

### RULE-001 DRY Reuse
- Priority: `P1`
- Context: `all`
- DO: Extract duplicated logic into helper methods/utilities.
- DON'T: Repeat normalization/validation/transformation blocks in 2+ places.
- Detection Patterns:
    - Similar blocks repeated across files with only variable-name changes.
    - Multiple inline normalization functions using the same regex/trim/lowercase sequence.
- Transform Example:
```typescript
// DON'T
const cleanA = (v: string) => v.replace(/\s+/g, ' ').trim().toLowerCase();
const cleanB = (v: string) => v.replace(/\s+/g, ' ').trim().toLowerCase();

// DO
private normalizeToken(v: string): string {
    return v.replace(/\s+/g, ' ').trim().toLowerCase();
}
```

### RULE-002 Single Responsibility
- Priority: `P1`
- Context: `all`
- DO: Keep each method focused on one purpose.
- DON'T: Mix action + assertion + data transformation in one method.
- Detection Patterns:
    - Methods with names like `openAndVerify` or `loadValidateAndSave`.
    - Methods containing both page interaction and assertion-heavy business checks.
- Transform Example:
```typescript
// DON'T
async openAndVerifyReport() {
    await this.openReport();
    await expect(this.page).toHaveURL(/report\//);
}

// DO
async openReport() { /* action only */ }
async assertReportLoaded() { /* assertion only */ }
```

### RULE-003 Explicit Parameters
- Priority: `P0`
- Context: `src/requests`, `tests`
- DO: Pass all required inputs explicitly.
- DON'T: Depend on hidden mutable object state.
- Detection Patterns:
    - Assertion methods reading from `this.last*`, `this.cached*Result`, or equivalent mutable fields.
    - Public methods with no parameters but validating dynamic runtime data.
- Transform Example:
```typescript
// DON'T
assertFiltersApplyCorrectly(filter: string): void

// DO
assertFiltersApplyCorrectly(config: ReportConfig, filter: string): void
```

### RULE-004 Fail Early With Actionable Errors
- Priority: `P0`
- Context: `all`
- DO: Emit errors with expected vs actual context.
- DON'T: Throw generic `Error('Failed')` messages.
- Detection Patterns:
    - Throws without dynamic context.
    - Assertions without failure message.
- Transform Example:
```typescript
// DON'T
throw new Error('Invalid report');

// DO
throw new Error(`Expected report format "Summary" but got "${actualFormat}".`);
```

### RULE-005 Normalize At Boundary
- Priority: `P1`
- Context: `src/pages`
- DO: Normalize data in Node before entering browser context.
- DON'T: Recreate normalization helpers inside `evaluate()` or `poll()` loops.
- Detection Patterns:
    - `evaluate(() => { const normalize... })`
    - Regex-heavy string transforms inside browser callback.
- Transform Example:
```typescript
// DON'T
await frame.evaluate(() => {
    const normalize = (v: string) => v.replace(/\s+/g, ' ').trim().toLowerCase();
});

// DO
const expected = this.normalizeFilterValue(label);
await frame.evaluate(({ expected }) => {
    // DOM query only
}, { expected });
```

### RULE-006 Reuse Normalization Methods
- Priority: `P1`
- Context: `src/pages`, `src/requests`
- DO: Reuse class-level normalization helpers.
- DON'T: Inline ad-hoc normalization if equivalent helper exists.
- Detection Patterns:
    - Duplicate token normalization regexes in multiple methods.
- Transform Example:
```typescript
// DON'T
const n = value.replace(/__c$/, '').replace(/\s+/g, ' ').trim().toLowerCase();

// DO
const n = this.normalizeFilterValue(value);
```

### RULE-007 Keep evaluate Minimal
- Priority: `P1`
- Context: `src/pages`
- DO: Restrict browser callbacks to DOM reads and simple comparisons.
- DON'T: Place heavy loops/transforms/business logic inside `evaluate()`.
- Detection Patterns:
    - Large callback bodies with array reductions/multi-step parsing.
- Transform Example:
```typescript
// DON'T
await frame.evaluate(() => complexGroupingValidation());

// DO
const expected = precomputeInNode(data);
await frame.evaluate(({ expected }) => isDomStateValid(expected), { expected });
```

### RULE-008 Locator Assertions First, Poll For Non-Locator Async
- Priority: `P0`
- Context: `src/pages`, `tests`
- DO: Use built-in locator assertions first. Use `expect.poll()` only for non-locator async conditions.
- DO: For Salesforce Lightning dynamic rendering where direct locator assertions are flaky, use a shared polling helper with explicit `timeout`, `intervals`, and failure `message` instead of ad-hoc retry loops.
- DON'T: Default to `expect.poll()` for simple DOM visibility/readiness checks.
- DON'T: Replace established Salesforce dynamic waits with raw `locator.waitFor()` when the reviewed expectation is interval-based polling via the shared helper.
- Detection Patterns:
    - `expect.poll()` wrapping locator checks that can be replaced by `await expect(locator)...`.
    - `waitForTimeout(...)` near assertions.
    - Retry loops with manual counter/sleep.
    - Repeated inline `expect.poll()` blocks with identical timeout/interval patterns instead of shared utilities such as `pollUntil`, `pollAnyVisible`, or `waitUntilHidden`.
- Transform Example:
```typescript
// DON'T
await expect.poll(async () => locator.isVisible(), {
    timeout: 15000,
    message: 'Expected filter panel to render',
}).toBe(true);

// DO
await expect(locator).toBeVisible();

// DO (Salesforce dynamic rendering exception, centralized)
await pollUntil(async () => {
    return await locator.isVisible().catch(() => false);
}, {
    timeout: 15000,
    intervals: [250, 500, 1000, 2000],
    message: 'Expected Salesforce-rendered field to become visible',
});

// DO (non-locator async state)
await expect.poll(async () => getBackendJobState(jobId), {
    timeout: 30000,
    message: 'Expected backend job to complete',
}).toBe('Completed');
```

### RULE-009 Keep Poll Predicates Cheap
- Priority: `P1`
- Context: `src/pages`
- DO: Use targeted checks in poll callbacks.
- DON'T: Run full DOM scans or heavy transformations on each poll tick.
- Detection Patterns:
    - `querySelectorAll('*')` in poll callback.
    - Frame lookup repeated inside poll callback.
- Transform Example:
```typescript
// DON'T
await expect.poll(async () => document.querySelectorAll('*').length > 100).toBe(true);

// DO
await expect.poll(async () => document.querySelector('.filterContainer') !== null).toBe(true);
```

### RULE-010 Lazy Init Expensive Resources
- Priority: `P1`
- Context: `src/requests`
- DO: Lazy-initialize API context and cache promise.
- DON'T: Recreate expensive clients repeatedly.
- Detection Patterns:
    - `createApiContext(...)` called in every public method.
- Transform Example:
```typescript
private apiContextPromise: Promise<APIRequestContext> | null = null;

private async getApiContext(): Promise<APIRequestContext> {
    if (!this.apiContextPromise) this.apiContextPromise = createApiContext(users.Admin);
    return this.apiContextPromise;
}
```

### RULE-011 Resource Cleanup Required
- Priority: `P0`
- Context: `src/requests`, `fixtures`, `tests`
- DO: Provide and call `dispose()` for contexts/resources.
- DON'T: Leak API/session/page-like resources.
- Detection Patterns:
    - Class owns context but has no `dispose()`.
    - Fixture creates API helper and no teardown call.
- Transform Example:
```typescript
// DO
await reportApi.dispose();
```

### RULE-012 Shared Config For Constants
- Priority: `P1`
- Context: `tests`, `src/config`
- DO: Centralize reusable constants in config files.
- DON'T: Hardcode shared filter/header names in many specs.
- Detection Patterns:
    - Same literal appears in 3+ test files.
- Transform Example:
```typescript
// DON'T
const required = ['Case Origin', 'Country', 'Region'];

// DO
import { REQUIRED_REPORT_FILTERS } from '../src/config/report-filters.config';
```

### RULE-013 One Assertion Per Step
- Priority: `P1`
- Context: `tests`
- DO: Keep each Given/When/Then step scoped to one logical outcome.
- DON'T: Bundle unrelated outcomes in one step.
- Detection Patterns:
    - Assertions in one step that validate different business outcomes.
    - Long step bodies mixing setup, action, and unrelated validations.
- Transform Example:
```typescript
// DON'T
await Then('report looks correct', async () => {
    await api.assertGrouping(...); // outcome A
    await api.assertSlaMapping(...); // unrelated outcome B
});

// DO
await Then('report structure is correct', async () => {
    await expect.soft(groupingOk).toBe(true);
    await expect.soft(headersOk).toBe(true);
});
```

### RULE-014 Use Typed Fixtures
- Priority: `P1`
- Context: `tests`, `src/fixtures`
- DO: Use fixture-injected page/api objects.
- DON'T: Instantiate core page/API classes manually in specs.
- Detection Patterns:
    - `new ReportPage(...)` or `new ReportApi(...)` inside test body.
- Transform Example:
```typescript
// DON'T
const reportApi = new ReportApi();

// DO
test('x', async ({ reportApi }) => { /* use fixture */ });
```

### RULE-015 Sparse High-Signal Logging
- Priority: `P2`
- Context: `all`
- DO: Log warnings/errors with context only when needed.
- DON'T: Keep noisy per-assertion info logs in committed code.
- Detection Patterns:
    - `console.log` in tight loops/assertion helpers.
    - Verbose logs without failure context.
- Transform Example:
```typescript
// DON'T
console.log('checking filter row', row);

// DO
console.warn(`Expected ${expectedCount}, got ${actualCount} (diff=${diff}).`);
```

### RULE-016 Prefer Boundary-Safe Text Matching
- Priority: `P0`
- Context: `src/pages`, `src/requests`
- DO: Prefer boundary-safe regex or exact normalized matching for UI labels.
- DON'T: Use reverse fuzzy matching (`a.includes(b) || b.includes(a)`) or overly broad substring checks.
- Detection Patterns:
    - Boolean OR combining reciprocal `includes()` checks.
    - Broad checks like `text.includes('account')` for labeled UI elements.
- Transform Example:
```typescript
// DON'T
name.includes(expected) || expected.includes(name)

// DO
await expect(locator).toHaveText(/^Accounts\b/i);
```

### RULE-017 Avoid title Attribute Matching
- Priority: `P1`
- Context: `src/pages`
- DO: Prefer semantic text nodes (`textContent`) in scoped containers; use `title` only when validating truncated/tooltip-only content.
- DON'T: Use `title` as the primary selector anchor or sole source when visible semantic text is available.
- Detection Patterns:
    - `getAttribute('title')` used as the primary selector anchor.
    - Assertions that only read `title` when visible text exists.
- Transform Example:
```typescript
// DON'T
const row = page.locator('[title="Account Name"]');

// DO
const label = row.querySelector('.slds-text-body_small')?.textContent ?? '';

// DO (truncated/tooltip-only validation)
const tooltip = await row.getAttribute('title');
expect(tooltip ?? '').toContain('Account Name');
```

### RULE-018 Inclusive UI Text Comparison
- Priority: `P1`
- Context: `src/pages`, `tests`
- DO: Use regex-based `toHaveText()` assertions for variable Salesforce wording.
- DON'T: Use broad `includes()` checks unless fuzzy matching is intentionally required.
- Detection Patterns:
    - Broad `includes()` checks like `text.includes('month')` for business-critical UI assertions.
    - `predicate === 'current month'` style assertions on UI strings.
- Transform Example:
```typescript
// DON'T
predicate.includes('month')

// DO
await expect(locator).toHaveText(/current month/i);

// DO (intentional fuzzy match)
expect(predicate.toLowerCase()).toContain('month');
```

### RULE-019 Avoid Hardcoded Exact Predicate Sets
- Priority: `P1`
- Context: `src/pages`, `tests`
- DO: Validate strict exact predicate/operator sets when they are contractually defined for the org.
- DON'T: Use keyword-only checks for contract-defined operator lists.
- Detection Patterns:
    - Keyword-only checks like `predicate.includes('equals')` for operator validation.
    - Exact-set assertions without a documented variance contract (org/localization/version) when UI is known to differ.
- Transform Example:
```typescript
// DON'T
predicate.includes('equals') || predicate.includes('greater')

// DO
const allowedOperators = new Set(['equals', 'not equal to', 'greater than']);
expect(allowedOperators.has(normalizedOperator)).toBe(true);

// DO (known org/localization variance)
expect(['equals', 'gleich', 'equivale a'].some((v) => normalizedOperator === v)).toBe(true);
```

### RULE-020 Scope Selectors To Containers
- Priority: `P0`
- Context: `src/pages`
- DO: Scope selectors to filter panel/dialog/container.
- DON'T: Query broad tags (`label`, `span`) globally.
- Detection Patterns:
    - Global selectors `page.locator('span')`, `document.querySelectorAll('label')` for business assertions.
- Transform Example:
```typescript
// DON'T
const rows = page.locator('span');

// DO
const rows = filterPanel.locator('.filterContainer .filterPredicate');
```

### RULE-021 Prefer Assertion APIs Over isVisible/count
- Priority: `P2`
- Context: `src/pages`, `tests`
- DO: Prefer `await expect(locator).toBeVisible()` for visibility assertions.
- DON'T: Use `count() > 0` or `isVisible()` as assertion substitutes.
- Detection Patterns:
    - `if (await locator.count() > 0)` used as assertion.
    - `if (await locator.isVisible())` used to assert readiness/visibility.
- Transform Example:
```typescript
// DON'T
if (await refreshButton.isVisible()) {
    // inferred assertion
}

// DO
await expect(refreshButton).toBeVisible();
```

### RULE-022 Cache Expensive Frame Lookup
- Priority: `P1`
- Context: `src/pages`
- DO: Cache `frameLocator`, not resolved `Frame`, for re-resilient frame access.
- DON'T: Cache resolved `Frame` objects across navigation/filter refresh flows.
- Detection Patterns:
    - Cached `Frame` instance fields reused after navigation/state transitions.
    - Multiple methods each calling full frame-discovery logic.
- Transform Example:
```typescript
// DON'T
private cachedReportFrame?: Frame;

// DO
private readonly reportFrame = this.page.frameLocator('iframe[title="Report"]');
```

### RULE-023 Selector Priority Ladder
- Priority: `P1`
- Context: `src/pages`
- DO: Prefer selectors in order: role -> label/text -> data-testid -> scoped CSS.
- DON'T: Start with dynamic classes or full-page wildcard patterns.
- Detection Patterns:
    - Selectors like `.slds-var-*` used as first-choice test anchors.
- Transform Example:
```typescript
// DON'T
page.locator('.slds-var-m-bottom_small.slds-show')

// DO
page.getByRole('button', { name: 'Filters' })
```

### RULE-024 Deterministic Test Behavior
- Priority: `P0`
- Context: `tests`, `src/requests`
- DO: Keep outcomes stable across reruns.
- DON'T: Use random selection or clock-dependent assertions without fixed controls.
- Detection Patterns:
    - `Math.random()` in assertions/test data selection.
    - `new Date()` used for expected-value construction.
- Transform Example:
```typescript
// DON'T
const sample = rows[Math.floor(Math.random() * rows.length)];

// DO
const sample = rows.find((r) => r.Name === TEST_DATA.KNOWN_CASE);
```

### RULE-025 Test Data Ownership
- Priority: `P0`
- Context: `tests`, `fixtures`
- DO: Create and clean up data in the test lifecycle.
- DON'T: Depend on mutable pre-existing org records.
- Detection Patterns:
    - Querying by hardcoded business record names with no setup.
- Transform Example:
```typescript
// DO
const record = await createTestCase({ Name: `Test_${Date.now()}` });
// ... assertions ...
await deleteTestCase(record.Id);
```

### RULE-026 Parallel Safety
- Priority: `P0`
- Context: `all`
- DO: Keep test logic free from shared mutable cross-test state.
- DON'T: Store run-specific data in static/global mutable members.
- Detection Patterns:
    - Mutable static fields holding current result/config.
- Transform Example:
```typescript
// DON'T
private static latestResult: unknown;

// DO
async verifyResult(result: unknown) { /* use argument only */ }
```

### RULE-027 Retries Are Last Resort
- Priority: `P1`
- Context: `tests`
- DO: Fix timing/selectors/data ownership root causes.
- DON'T: Use retries to hide deterministic failures.
- Detection Patterns:
    - Suite-level retries added with unresolved flaky selector/timing issues.
- Transform Example:
```typescript
// DON'T
test.describe.configure({ retries: 2 });

// DO
await expect.poll(/* explicit readiness condition */).toBe(true);
```

### RULE-028 Separate UI Actions From Assertions
- Priority: `P1`
- Context: `src/pages`
- DO: Keep action-only and assertion-only methods clear, and allow explicit composite methods when success verification is required.
- DON'T: Hide critical post-action verification implicitly in generic action helpers.
- Detection Patterns:
    - Generic action helpers with no success verification where failure is silent.
    - Composite methods that perform assertions without explicit naming (for example, missing `AndAssert`/`assert*`).
- Transform Example:
```typescript
// DON'T
async openReport() {
    await clickOpen();
}

// DO
async openReport() { await clickOpen(); }
async assertReportLoaded() { await expect(this.page).toHaveURL(/report/); }

// DO (explicit composite)
async openReportAndAssertLoaded() {
    await clickOpen();
    await expect(this.page).toHaveURL(/report/);
}
```

### RULE-029 Keep Business Logic Out Of Page Objects
- Priority: `P1`
- Context: `src/pages`, `src/requests`
- DO: Put business/data validation in API/service layer.
- DON'T: Embed business aggregation rules in page object classes.
- Detection Patterns:
    - Page object methods performing data grouping/mapping calculations.
- Transform Example:
```typescript
// DON'T
class ReportPage { async verifyAgeBuckets() { /* business logic */ } }

// DO
class ReportPage { async assertRowsVisible() { /* UI only */ } }
class ReportApi { async verifyAgeBuckets() { /* business logic */ } }
```

### RULE-030 CI-Friendly Test Design
- Priority: `P0`
- Context: `tests`, `fixtures`
- DO: Ensure headless, order-independent, environment-driven configuration.
- DON'T: Depend on local-only setup or machine-specific assumptions.
- Detection Patterns:
    - Local path assumptions or hardcoded environment-only values.
    - Tests requiring manual pre-steps not encoded in fixtures/setup.
- Transform Example:
```typescript
// DON'T
const orgUrl = process.env.ORG_URL; // without fallback/fixture validation

// DO
test.use({ baseURL: process.env.BASE_URL || 'https://qa.example.com' });
```

### RULE-031 Observability On Failure Only
- Priority: `P2`
- Context: `tests`
- DO: Capture screenshots/log bundles primarily on failure.
- DON'T: Always capture heavy artifacts on success.
- Detection Patterns:
    - Unconditional screenshot/video collection in `afterEach`.
- Transform Example:
```typescript
test.afterEach(async ({ page }, testInfo) => {
    if (testInfo.status !== 'passed') {
        await page.screenshot({ path: `failure-${testInfo.title}.png` });
    }
});
```

### RULE-032 Clear Abstraction Layers
- Priority: `P2`
- Context: `tests`, `src/pages`, `src/requests`
- DO: Keep language per layer: tests=business, pages=UI, requests=data.
- DON'T: Cross-contaminate layer responsibilities.
- Detection Patterns:
    - Business policy language deeply embedded in page locators.
    - UI selector logic embedded in API assertion modules.
- Transform Example:
```typescript
// DO
await Then('cases are grouped by age', () => reportApi.assertGroupedByAgingBucket(...));
```

### RULE-033 Handle Lightning Re-renders Safely
- Priority: `P0`
- Context: `src/pages`, `tests`
- DO: Re-resolve locators after Lightning navigation, save, tab switches, and modal transitions.
- DON'T: Keep ElementHandle-like assumptions across Salesforce re-renders.
- Detection Patterns:
    - Storing resolved element handles or values before a save/navigation and acting on them afterwards.
    - Reading a field once, clicking save, then asserting the old locator/value without re-query.
- Transform Example:
```typescript
// DON'T
const statusText = await status.innerText();
await saveButton.click();
expect(statusText).toBe('Prospect');

// DO
await saveButton.click();
await expect(page.getByText(/^Prospect$/i).first()).toBeVisible();
```

### RULE-034 Always Assert Toast Outcomes
- Priority: `P0`
- Context: `src/pages`, `tests`
- DO: Assert success or expected blocking/error toasts after save/submit/delete actions.
- DON'T: Click a mutating action and continue without verifying the outcome.
- Detection Patterns:
    - `click()` on buttons named Save/Submit/Delete/Activate followed by navigation or field assertions only.
    - Save helpers returning before checking toast, dialog, or persisted field state.
- Transform Example:
```typescript
// DON'T
await saveButton.click();

// DO
await saveButton.click();
await expect(page.getByText(/saved|enregistr/i).first()).toBeVisible();
```

### RULE-035 Console App Tab Awareness
- Priority: `P1`
- Context: `src/pages`, `tests`
- DO: Resolve and use the active Salesforce page/tab after actions that can open console subtabs or new pages.
- DON'T: Assume the original `page` is still the active work surface after login-as, record open, or console navigation.
- Detection Patterns:
    - Calling assertions on the original page immediately after actions known to create a new page/tab.
    - Ignoring `context.pages()` after login-as or console-subtab flows.
- Transform Example:
```typescript
// DON'T
await loginAs.click();
await expect(page.getByText(/Logged in as/i)).toBeVisible();

// DO
await loginAs.click();
const activePage = await resolveActiveSalesforcePageFromRoot(page, sfHomeUrl);
await expect(activePage.getByText(/Logged in as/i)).toBeVisible();
```

### RULE-036 Avoid Dynamic Salesforce IDs
- Priority: `P0`
- Context: `src/pages`, `tests`
- DO: Anchor selectors on roles, labels, stable record URLs, object API names, and visible business text.
- DON'T: Select by dynamic Lightning ids such as generated tab ids, component ids, or opaque DOM ids.
- Detection Patterns:
    - Selectors like `#tab-*`, `[id^="brandBand_"]`, or generated `aura:id`/LWC ids.
    - Tests depending on a specific Salesforce 15/18-character record id unless the test created it.
- Transform Example:
```typescript
// DON'T
page.locator('#tab-3');

// DO
page.getByRole('tab', { name: /Details|Détails/i });
```

### RULE-037 Stable Record Navigation
- Priority: `P1`
- Context: `src/pages`, `tests`
- DO: Navigate to records using stable search criteria, object routes, or returned record ids from owned test data.
- DON'T: Depend on recently viewed lists, current tab order, or manually prepared records.
- Detection Patterns:
    - Opening the first row from Recent without filtering/searching.
    - Navigating to hardcoded records that the test did not create or explicitly own.
- Transform Example:
```typescript
// DON'T
await page.getByRole('link', { name: /Recently Viewed/i }).click();
await page.locator('tbody tr a').first().click();

// DO
await searchAndOpenAccount(page, expectedName, expectedSiret);
```

### RULE-038 Guard Against Silent Iframe Reloads
- Priority: `P1`
- Context: `src/pages`, `tests`
- DO: Use `frameLocator` for iframe-hosted UI and re-check readiness after iframe-triggered actions.
- DON'T: Cache resolved frame objects across submit/save/reload boundaries.
- Detection Patterns:
    - Iterating `page.frames()` once and reusing the resolved frame after a click that can reload the iframe.
    - Storing `Frame` fields on page objects.
- Transform Example:
```typescript
// DON'T
const frame = page.frames().find((f) => /vfFrame/.test(f.url()));
await frame!.getByRole('button', { name: 'Save' }).click();

// DO
const frame = page.frameLocator('iframe[name^="vfFrame"]');
await frame.getByRole('button', { name: 'Save' }).click();
await expect(frame.getByText(/saved/i)).toBeVisible();
```

### RULE-039 Avoid SLDS Utility Class Anchoring
- Priority: `P1`
- Context: `src/pages`
- DO: Prefer roles, labels, text, object routes, and scoped structural selectors before SLDS classes.
- DON'T: Use SLDS utility classes as primary anchors for business-critical assertions.
- Detection Patterns:
    - Selectors anchored on `.slds-var-*`, spacing/display classes, or purely presentational SLDS classes.
    - Business assertions using SLDS class chains without a role/text/label scope.
- Transform Example:
```typescript
// DON'T
page.locator('.slds-var-m-bottom_small.slds-show');

// DO
page.getByRole('button', { name: /Filters/i });
```

### RULE-040 Control Org Time Dependencies
- Priority: `P0`
- Context: `tests`, `fixtures`, `src/requests`
- DO: Pass clock-sensitive inputs explicitly or derive them from a configurable test clock.
- DON'T: Build expected business values from the live local clock without an override.
- Detection Patterns:
    - `new Date()` used for expected Salesforce values.
    - Date ranges whose meaning changes by timezone, org locale, or execution time.
- Transform Example:
```typescript
// DON'T
const expectedDate = new Date().toLocaleDateString('fr-FR');

// DO
const expectedDate = getControlledBusinessDate(process.env.TEST_BUSINESS_DATE);
```

### RULE-041 Avoid networkidle For Readiness
- Priority: `P0`
- Context: `src/pages`, `tests`
- DO: Wait for user-visible readiness: URL, role, label, toast, spinner hidden, or specific data rendered.
- DON'T: Use `networkidle` as a proxy for Salesforce/SPA readiness.
- Detection Patterns:
    - `waitUntil: 'networkidle'`
    - `page.waitForLoadState('networkidle')`
- Transform Example:
```typescript
// DON'T
await page.goto(url, { waitUntil: 'networkidle' });

// DO
await page.goto(url, { waitUntil: 'domcontentloaded' });
await expect(page.getByRole('navigation', { name: /Global Header/i })).toBeVisible();
```

### RULE-042 Defensive Handling Of Virtualized Lists
- Priority: `P1`
- Context: `src/pages`
- DO: Search/filter virtualized Salesforce lists or scroll with bounded, observable stopping conditions.
- DON'T: Assume `count()` represents all records in a virtualized table/list.
- Detection Patterns:
    - Assertions that rely on all rows being present after `locator('tbody tr').count()`.
    - Unbounded scrolling until a row appears.
- Transform Example:
```typescript
// DON'T
expect(await page.locator('tbody tr').count()).toBeGreaterThan(100);

// DO
await listSearch.fill(expectedRecord);
await listSearch.press('Enter');
await expect(page.getByRole('link', { name: expectedRecord })).toBeVisible();
```

## Enforcement Notes

- `P0` and `P1` violations should fail PR checks unless explicitly waived.
- Waivers must include: Rule ID, justification, and expiration date.
- Auto-fixes should preserve behavior and improve determinism/readability.

## Project Exceptions

- `RULE-031`: Success-path screenshots are allowed when they are explicit business evidence for client-facing reports, such as activation/rejection/address-rule proof. These captures should stay narrowly scoped where possible and must not replace failure-only Playwright trace/screenshot/video settings.
- `RULE-039`: SLDS classes are allowed only as scoped Salesforce fallbacks after role/text/label/object-route selectors have been tried. Any SLDS fallback should be paired with a business label, role, or containing record section so cosmetic class changes are less likely to break tests.

## References

- Playwright Best Practices: https://playwright.dev/docs/best-practices
- Playwright Locators: https://playwright.dev/docs/locators
- Playwright Fixtures: https://playwright.dev/docs/test-fixtures
