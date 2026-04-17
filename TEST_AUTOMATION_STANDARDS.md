# Test Automation Standards

This document captures proactive standards to reduce repeat review comments in Playwright + Salesforce E2E automation.

## Goals
- Keep tests stable across Salesforce async/dynamic rendering.
- Keep specs readable for non-developers.
- Keep implementations reusable, deterministic, and diagnosable on failure.

## Mandatory Standards
- Use stable, user-facing locators:
- Prefer role/label/text-based selectors scoped to semantic containers.
- Avoid brittle position/structure selectors when a semantic locator exists.

- Handle off-screen and dynamic content explicitly:
- Scroll and synchronize before visibility/assertion for below-fold targets.
- Do not assume element visibility without deterministic wait strategy.

- Keep shared behavior centralized:
- Implement common actions once (for example cookie dismiss) and reuse everywhere.
- Do not duplicate utility logic across pages/specs.

- Avoid silent error swallowing:
- Do not use empty `catch` handlers.
- Replace with explicit branching, bounded retries, and meaningful context on failure/warn.

- Standardize polling-based waits:
- Prefer `expect.poll` for async Salesforce state changes.
- Always provide explicit `timeout`, `intervals`, and clear `message`.

- Reuse wait utilities:
- Put common polling/wait patterns in shared helpers.
- Avoid custom per-file retry loops when a shared helper can be used.

- Use fixture-owned typed test data:
- Keep randomized data generation in fixtures/factories, not ad-hoc in spec bodies.
- Keep fixture types explicit and aligned to page/util contracts.

- Ensure deterministic reruns:
- Support `seed` and/or env overrides for generated data.
- Make flaky reproductions possible from CI/local rerun.

- Keep one source of truth for helper functions:
- Common helpers like regex escaping must have a single implementation.
- Update imports to the shared helper and remove local duplicates.

- Require intent-focused comments on new functions:
- Every newly created function must include a concise comment describing purpose, behavior, or key assumption.
- Comments must add meaning (intent/edge case), not just repeat the function name.

- Write intent-first specs:
- Use `test.describe` and BDD-style `Given/When/Then/And`.
- Keep spec body focused on business flow, not UI mechanics.

- Keep raw Playwright mechanics out of specs:
- Avoid direct selector construction and low-level UI choreography in specs.
- Move UI details into page objects and utility functions.

- Add setup/auth diagnostics:
- Setup project failures must include explicit step context.
- Attach artifacts on failure (current URL, key state checks, screenshot).

## Definition Of Done For New/Updated Tests
- Spec uses intent-first structure and readable business steps.
- Locators are semantic and scoped.
- Async waits use shared helpers or `expect.poll` with explicit options.
- No empty catches remain.
- Randomized data is fixture-backed and reproducible.
- Shared logic is not duplicated.
- Failure diagnostics are attached for setup-critical paths.

## Optional Prompt Template For Future Review Rounds
Use this in future asks:

`Apply TEST_AUTOMATION_STANDARDS.md to this change. Refactor for semantic locators, shared utilities, expect.poll-based waits with explicit intervals/timeouts/messages, fixture-owned deterministic data, no empty catches, and BDD-style readable specs. Add failure diagnostics for setup/auth critical paths.`
