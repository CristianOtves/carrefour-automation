# Carrefour-Playwright-Automation

Playwright end-to-end automation for Promocash registration and Contact a Store flows, with Salesforce verification.

This README is intentionally written so AI reviewers can evaluate test quality, architecture, and reliability consistently.

## 1. Purpose

- Validate customer-facing flows from web UI to Salesforce data persistence.
- Keep tests maintainable through Page Object Model (POM), shared fixtures, and reusable utilities.
- Produce traceable evidence for entered vs observed Salesforce values.

## 2. Quick Start

### Install

```bash
npm install
```

### Configure Environment

1. Copy values from .env.example into local env files.
2. Keep secrets only in local files, never committed.
3. Ensure Salesforce values are present before running setup.

Required source of truth for variables:

- .env.example
- secrets/credentials.example.json

### Run Flows

```bash
# Salesforce auth setup (creates playwright/.auth/sf-user.json)
npm run test:sf:setup

# Main registration flow + Salesforce verification
npm run test:baseline

# Contact flow
npx playwright test tests/e2e/contact-a-store.spec.ts --project=chromium --workers=1

# Open HTML report
npm run report:open
```

## 3. Repository Map

- tests/auth.setup.ts: Salesforce setup project that writes authenticated storage state.
- tests/e2e/: End-to-end specs.
- src/pages/: POM classes for UI workflows.
- src/fixtures/test-fixtures.ts: shared custom fixture with generated registration data.
- src/data/factories/: deterministic or randomized test data generators.
- src/utils/: Salesforce helpers, verification helpers, and cross-flow utilities.
- artifacts/registration-output/latest-registration.json: persisted registration artifact for follow-up verification.

## 4. Testing Conventions

### Spec Design

- Specs should be orchestration-only and readable.
- Prefer Given, When, Then via test.step labels.
- Keep low-level selectors and retries in page or utility layers, not inside specs.

### POM Design

- Methods should represent business workflows, not click-level primitives.
- Prefer explicit names such as selectLegalForm, completeCompanyStep, acceptTermsAndSubmit.
- Use resilient locators: getByRole and readable regex/text patterns.

### Waiting Strategy

- Avoid fixed sleeps where possible.
- Prefer expect polling for asynchronous Salesforce indexing and dynamic UI readiness.
- If temporary delay is unavoidable, document why and scope it narrowly.

### Evidence and Artifacts

- Attach entered-vs-observed verification summaries to each test.
- Keep traceability artifacts for cross-flow dependencies.
- Preserve Playwright report, trace, screenshot, and video outputs configured in playwright.config.ts.

## 5. AI Evaluation Checklist

Use this checklist when reviewing new tests or pull requests.

### A. Architecture and Structure

- Does the spec stay thin and orchestration-focused?
- Is repeated UI logic moved to src/pages or src/utils?
- Is shared data generated via fixtures or factories rather than inline literals?

### B. Reliability and Flakiness Risk

- Are waits condition-based rather than time-based?
- Are locators role-based and stable?
- Are retries and fallback logic centralized in reusable layers?

### C. Salesforce Integration Quality

- Are auth prerequisites validated early (for example SF_HOME_URL)?
- Is asynchronous indexing handled with polling?
- Are verification mismatches reported with clear field-level output?

### D. Test Data and Isolation

- Is generated data valid and realistic (for example SIRET format)?
- Does the test avoid hidden coupling with previous runs unless explicitly documented?
- Are deterministic defaults used where randomness can cause ambiguity?

### E. Security and Environment Hygiene

- No credentials hardcoded in specs, pages, or utilities.
- Env variables are read from .env and .env.local conventions.
- secrets templates remain placeholders only.

### F. Reporting and Debuggability

- Does the test attach useful context for failures?
- Are swallowed errors minimized or explained?
- Can a failure be diagnosed from HTML report plus attachments alone?

## 6. AI Scoring Rubric

Score each category from 0 to 2.

- 0: Fails standard
- 1: Partially meets standard
- 2: Fully meets standard

Categories:

1. POM boundaries
2. Spec readability (Given, When, Then)
3. Wait strategy (polling over sleeps)
4. Fixture and data factory usage
5. Salesforce verification robustness
6. Env and secret hygiene
7. Artifact quality and failure diagnostics

Interpretation:

- 12 to 14: production-grade
- 9 to 11: acceptable with minor improvements
- 6 to 8: moderate risk, refactor recommended
- 0 to 5: high risk, significant rewrite needed

## 7. Red Flags for AI Reviewers

- Hardcoded waitForTimeout used as primary synchronization.
- Large specs with many direct selectors and no workflow abstraction.
- Repeated helper logic across multiple files.
- Missing verification attachments or unclear assertion messages.
- Secrets or credentials in source code.

## 8. Minimum Acceptance Gate for New Tests

Before approving:

1. Test runs locally with configured env values.
2. Assertions produce actionable failure output.
3. At least one artifact attachment captures business-level verification context.
4. New logic respects existing folder boundaries and naming conventions.
5. No new hardcoded sleeps added without documented reason.

## 9. Suggested AI Reviewer Prompt

Use this prompt for consistent evaluation:

```text
Review this automation change as a senior Playwright + Salesforce QA engineer.
Evaluate architecture boundaries (spec vs POM vs utils), wait strategy,
fixture/data usage, env/secret hygiene, and artifact quality.
Report findings by severity with file and line references,
then provide a score using the project rubric from README.
```

## 10. Canonical Playwright Documentation Index

Use this index as the baseline reference for all AI evaluations.
When reviewing code, prefer these pages first and cite the exact page URL used.

### Getting Started

- https://playwright.dev/docs/intro
- https://playwright.dev/docs/writing-tests
- https://playwright.dev/docs/codegen-intro
- https://playwright.dev/docs/running-tests
- https://playwright.dev/docs/trace-viewer-intro
- https://playwright.dev/docs/ci-intro
- https://playwright.dev/docs/getting-started-vscode
- https://playwright.dev/docs/getting-started-cli
- https://playwright.dev/docs/getting-started-mcp

### Release Channels

- https://playwright.dev/docs/release-notes
- https://playwright.dev/docs/canary-releases

### Playwright Test

- https://playwright.dev/docs/test-agents
- https://playwright.dev/docs/test-annotations
- https://playwright.dev/docs/test-cli
- https://playwright.dev/docs/test-configuration
- https://playwright.dev/docs/test-use-options
- https://playwright.dev/docs/emulation
- https://playwright.dev/docs/test-fixtures
- https://playwright.dev/docs/test-global-setup-teardown
- https://playwright.dev/docs/test-parallel
- https://playwright.dev/docs/test-parameterize
- https://playwright.dev/docs/test-projects
- https://playwright.dev/docs/test-reporters
- https://playwright.dev/docs/test-retries
- https://playwright.dev/docs/test-sharding
- https://playwright.dev/docs/test-timeouts
- https://playwright.dev/docs/test-typescript
- https://playwright.dev/docs/test-ui-mode
- https://playwright.dev/docs/test-webserver

### Guides

- https://playwright.dev/docs/library
- https://playwright.dev/docs/accessibility-testing
- https://playwright.dev/docs/input
- https://playwright.dev/docs/test-assertions
- https://playwright.dev/docs/api-testing
- https://playwright.dev/docs/auth
- https://playwright.dev/docs/actionability
- https://playwright.dev/docs/best-practices
- https://playwright.dev/docs/browsers
- https://playwright.dev/docs/chrome-extensions
- https://playwright.dev/docs/clock
- https://playwright.dev/docs/test-components
- https://playwright.dev/docs/debug
- https://playwright.dev/docs/dialogs
- https://playwright.dev/docs/downloads
- https://playwright.dev/docs/evaluating
- https://playwright.dev/docs/events
- https://playwright.dev/docs/extensibility
- https://playwright.dev/docs/frames
- https://playwright.dev/docs/handles
- https://playwright.dev/docs/browser-contexts
- https://playwright.dev/docs/locators
- https://playwright.dev/docs/mock
- https://playwright.dev/docs/mock-browser-apis
- https://playwright.dev/docs/navigations
- https://playwright.dev/docs/network
- https://playwright.dev/docs/other-locators
- https://playwright.dev/docs/pages
- https://playwright.dev/docs/pom
- https://playwright.dev/docs/screenshots
- https://playwright.dev/docs/service-workers
- https://playwright.dev/docs/aria-snapshots
- https://playwright.dev/docs/codegen
- https://playwright.dev/docs/touch-events
- https://playwright.dev/docs/trace-viewer
- https://playwright.dev/docs/videos
- https://playwright.dev/docs/test-snapshots
- https://playwright.dev/docs/webview2

### Other

- https://playwright.dev/docs/languages

### AI Evaluation Rule

If an AI review recommendation conflicts with project code style or assumptions,
the recommendation must include at least one supporting URL from this index.

## 11. Extracted Playwright Rules for AI Evaluation

This section distills actionable rules from the canonical docs index above.
AI reviewers should use these rules as defaults and then cite the source page(s).

### A. Locator and Selector Rules

- Prioritize user-facing locators first: getByRole, getByLabel, getByText, getByPlaceholder, getByAltText, getByTitle.
- Prefer role + accessible name for interactive elements.
- Use text locators mainly for non-interactive content assertions.
- Use getByTestId when user-facing locators are not stable enough.
- Avoid CSS/XPath chains tied to DOM structure unless there is no better contract.
- Keep locators strict and unique; avoid first, nth, last unless order is the business contract.
- Use locator filtering and chaining instead of brittle long selectors.

Primary sources:

- https://playwright.dev/docs/locators
- https://playwright.dev/docs/best-practices

### B. Waiting and Assertion Rules

- Do not add manual sleeps for UI readiness unless strictly justified.
- Rely on auto-waiting and actionability checks for actions.
- Use web-first async assertions and always await them.
- Prefer auto-retrying assertions over immediate value checks for UI state.
- Use expect.poll or expect.toPass for eventually consistent backend states.
- Add custom assertion messages for clearer report diagnostics.

Primary sources:

- https://playwright.dev/docs/actionability
- https://playwright.dev/docs/test-assertions
- https://playwright.dev/docs/best-practices

### C. Isolation, Parallelism, and Retries Rules

- Keep tests independent so they can run in any order and in parallel.
- Understand that workers are restarted after failures; do not rely on worker process memory between tests.
- Use retries to classify flaky behavior, not to hide deterministic bugs.
- Avoid serial mode unless dependency is truly unavoidable.
- Use workerIndex and parallelIndex to isolate test data in parallel runs.
- Limit workers and maxFailures in CI to balance speed and stability.

Primary sources:

- https://playwright.dev/docs/browser-contexts
- https://playwright.dev/docs/test-parallel
- https://playwright.dev/docs/test-retries

### D. Fixture and POM Rules

- Prefer fixtures over repetitive before/after setup patterns.
- Use test.extend for custom fixtures and keep setup and teardown in one place.
- Use worker-scoped fixtures for expensive one-time worker setup.
- Keep fixtures typed and composable; only initialize fixtures that tests request.
- Keep specs orchestration-focused and move page mechanics into POM/workflow helpers.
- Keep page objects as high-level business actions, not raw click wrappers.

Primary sources:

- https://playwright.dev/docs/test-fixtures
- https://playwright.dev/docs/pom

### E. Authentication and Secret Handling Rules

- Use setup project plus storageState for shared-auth scenarios.
- Store auth files under playwright/.auth and never commit them.
- Use one account per worker when tests mutate server-side state.
- Reset storageState explicitly for tests that must run unauthenticated.
- Prefer API authentication route when available and faster than UI login.
- Treat traces, reports, and logs as potentially sensitive artifacts.

Primary sources:

- https://playwright.dev/docs/auth
- https://playwright.dev/docs/ci-intro

### F. Configuration and Timeout Rules

- Keep runner-level options at top config level, not inside use.
- Configure retries, workers, reporters, projects, and testDir explicitly.
- Maintain separate strategy for test timeout and expect timeout.
- Use single-test timeout overrides sparingly and with rationale.
- Prefer fixing flakiness root causes over raising low-level action timeouts.
- Set globalTimeout in CI to avoid runaway pipelines.

Primary sources:

- https://playwright.dev/docs/test-configuration
- https://playwright.dev/docs/test-timeouts

### G. Debugging and Reporting Rules

- Use UI mode and Inspector as primary local debugging tools.
- Keep trace on-first-retry in CI for balanced signal and cost.
- Use HTML report as primary artifact for triage and step history.
- Attach business-context artifacts to improve failure forensics.
- Choose reporter verbosity by environment, concise on CI and rich locally.

Primary sources:

- https://playwright.dev/docs/running-tests
- https://playwright.dev/docs/debug
- https://playwright.dev/docs/trace-viewer-intro
- https://playwright.dev/docs/test-reporters

### H. CI and Tooling Rules

- Run tests on every pull request and main branch push.
- Use Linux CI runners by default for cost and consistency.
- Install only needed browsers in CI when cross-browser execution is not required.
- Keep Playwright version current and track release notes.
- Use linting and no-floating-promises checks to catch missing awaits.

Primary sources:

- https://playwright.dev/docs/ci-intro
- https://playwright.dev/docs/best-practices
- https://playwright.dev/docs/release-notes

### AI Review Output Contract

Each AI review should provide:

1. Severity.
2. File and line reference.
3. Recommended code change.
4. Why it matters (flakiness, maintainability, security, or speed).
5. At least one supporting Playwright docs URL from this README index.

---

## 12. Spec File Architecture Rules (STRICT)

### Rule 1 — Spec Files Are Business-Language Only

A spec file **must** contain only:
- `Given / When / Then` step calls
- High-level business assertions in plain language
- `test.step()` labels that a non-developer can read

A spec file **must NOT** contain:
- Selectors (`#id`, `.class`, `xpath`, `getByRole`, `locator(...)`)
- Raw Playwright calls (`page.click`, `page.fill`, `page.goto`, etc.)
- Loops, conditionals, or inline logic
- Data construction or transformation

**GOOD — anyone can read this:**
```ts
test('User can log in', async ({ app }) => {
  await app.given.userIsOnLoginPage();
  await app.when.userLogsInWithValidCredentials();
  await app.then.dashboardIsVisible();
});
```

**BAD — defeats the purpose:**
```ts
await page.goto('/login');
await page.fill('#email', 'test@test.com');
await page.fill('#password', '123456');
await page.click('button[type=submit]');
await expect(page.locator('.dashboard')).toBeVisible();
```

---

### Rule 2 — Layered Architecture

```
/tests
  /specs        ← ONLY Given/When/Then
  /steps        ← business actions (glue layer)
  /pages        ← POM (selectors + UI logic)
  /fixtures     ← setup (test context)
  /utils        ← helpers (API, data, etc.)
```

---

### Rule 3 — Step Layer (Given / When / Then)

The step layer bridges business intent and technical implementation.

**Responsibilities:**
- Translate intent → technical actions
- Call Page Objects
- Keep method names meaningful and human-readable

```ts
export class LoginSteps {
  constructor(private pages: Pages) {}

  async userIsOnLoginPage() {
    await this.pages.login.goto();
  }

  async userLogsInWithValidCredentials() {
    await this.pages.login.login('test@test.com', '123456');
  }

  async dashboardIsVisible() {
    await this.pages.dashboard.assertVisible();
  }
}
```

---

### Rule 4 — Page Object Model (POM)

POM is where all technical complexity is allowed and **must be isolated**.

✅ Allowed: selectors, Playwright locators, low-level interactions  
❌ Not allowed: business language, test-level assertions, Given/When/Then naming

```ts
export class LoginPage {
  readonly email = this.page.locator('#email');
  readonly password = this.page.locator('#password');
  readonly submit = this.page.locator('button[type=submit]');

  async goto() { await this.page.goto('/login'); }

  async login(email: string, password: string) {
    await this.email.fill(email);
    await this.password.fill(password);
    await this.submit.click();
  }
}
```

---

### Rule 5 — Fixture Injection

Use Playwright fixtures to inject the `app` step layer so specs never instantiate pages directly.

```ts
export const test = base.extend<{
  app: { given: LoginSteps; when: LoginSteps; then: LoginSteps };
}>({
  app: async ({}, use) => {
    const steps = new LoginSteps(pages);
    await use({ given: steps, when: steps, then: steps });
  },
});
```

---

### Rule 6 — Naming Conventions

| Layer  | Pattern | Example |
|--------|---------|---------|
| Given  | `userIs...` / `userHas...` | `userIsOnLoginPage` |
| When   | `user[Verb]...` | `userLogsInWithValidCredentials` |
| Then   | `[noun]IsVisible` / `[noun]Contains...` | `dashboardIsVisible` |

Use natural language phrasing. Never use technical wording in step names.

---

### Rule 7 — Anti-Patterns

| Anti-pattern | Why it fails |
|---|---|
| `await loginPage.doLogin()` | Vague — not business-readable |
| `if (userType === 'admin') { ... }` inside spec | Logic belongs in steps/utils, not specs |
| Assertions mixed with POM traversal | Keeps specs unreadable and POMs impure |
| Raw `page.goto` / `page.fill` in spec | Spec becomes a script, not a story |

---

### Rule 8 — Golden Rule Checklist

Before committing a test, verify:
- [ ] Can a non-developer read and understand it?
- [ ] Does it describe business behavior, not UI steps?
- [ ] Is all technical detail hidden in POM/steps?
- [ ] Is the spec file under ~15 lines of actual test logic?

If any answer is **no** → refactor before merging.

---

### AI Evaluation Rule — Spec Compliance

When reviewing spec files, flag any file that:
1. Contains a direct Playwright API call (`page.*`, `locator(`, `getByRole(`, `fill(`, `click(`, `goto(`) outside of a POM or util
2. Contains a selector string (`#`, `.`, `[`, `xpath=`)
3. Contains a loop (`for`, `while`, `forEach`) or inline conditional (`if`, `? :`)
4. Instantiates a `new PageObject(page)` inside the spec body rather than via fixture
5. Has more than ~15 lines of substantive logic in a single `test()` block

Classify findings as: **CRITICAL** (rules 1–3) or **WARNING** (rules 4–5).