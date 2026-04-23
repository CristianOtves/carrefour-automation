# Reporting_v2

This folder is organized into logical units:

- `scripts/` — data collection and report generation scripts
- `data/jira-epics/` — normalized epic/story JSON data from Jira
- `styling/` — styled report app project
- `reports/` — generated single-file report HTML and coverage history

## Output structure

Each file in `data/jira-epics/` has this shape:

```json
{
    "<Epic Name>": [
        {
            "story_id": "ABC-123",
            "story_status": "Done",
            "story_summary": "Summary goes here",
            "manual": "yes",
            "manual_tc_id": "ABC-999",
            "manual_oos_reason": "",
            "automation": "oos",
            "automation_tc_id": "",
            "automation_OOS_reason": "access to client system not granted",
            "automation_status": "in progress",
            "automation_coverage_pct": 60,
            "automation_ac_total": 5,
            "automation_ac_completed": 2,
            "automation_ac_breakdown": [
                {"ac": "AC-01", "coverage": 100, "steps": 5, "coveredSteps": 5},
                {"ac": "AC-02", "coverage": 0, "steps": 4, "coveredSteps": 0}
            ]
        }
    ]
}
```

`manual` is set to `yes` when one or more linked Jira issues are test cases (by issue type name). It remains `empty` when no test case is provided. This means manual check must be performed why the test cae is not present. It can be set to `OOS` when testing is not applicable, e.g dev task, descoped, client tested etc.
`manual_tc_id` is populated with all the test cases which are linked to the story.
`manual_oos_reason` is populated manually based on the reason why this is out of scope.
the same is valid for the `automation` key:value pairs.
`automation_status` is automatically detected based on AC coverage in matching spec files (`done`, `in progress`, `todo`).
AC matching uses Jira story description (`AC-01`, `AC-02`, etc.) and `test('AC-..')` titles under `test.describe('@DRMSC-<storyId> ...')` blocks.
Each Gherkin step comment (`Given/When/Then/And/But`) is weighted equally inside an AC. Step coverage requires executable code below that step.
Story completion is the average of all AC coverages for that story.

Manual test links can also be sourced from a dedicated test query via `JIRA_TEST_JQL` (default: `project = 16384 AND issuetype = Test AND issueLinkType = tests`).

## Setup

1. Copy `.env.example` to `.env` and fill in credentials.
2. Provide Jira auth as either:

- `JIRA_BEARER_TOKEN` (recommended when Postman works with Bearer), or
- `JIRA_EMAIL` + `JIRA_API_TOKEN` (Basic auth fallback).

3. Keep `JIRA_API_VERSION=2` for Jira Server/Data Center (set `3` for Jira Cloud).
4. Optionally set `JIRA_TEST_JQL` and `JIRA_TEST_LINK_TYPE` to control how linked manual tests are collected.

## Run

```bash
cd Reporting_v2
node scripts/fetch-jira-epics.js
node scripts/generate-html-repot.js
```

`scripts/generate-html-repot.js` uses the Jira epic data directly after fetching epics.

## Performance aggregation

Use the performance log aggregator CLI to process API timing logs and output consolidated endpoint stats:

```bash
node report.js ./api-response-times
```

Optional flags:

- `--output ./reports` to override output folder
- `--archive` to move processed `.json` files to an archive directory
- `--archiveDir ./api-response-times-archive` to set archive folder
- `--delete` to delete processed `.json` files after aggregation

The aggregated file is saved as `reports/aggregated-YYYY-MM-DD.json`.

When running `scripts/generate-html-repot.js`, processed files in `api-response-times/` are deleted by default after successful aggregation.
Set `PERFORMANCE_DELETE_PROCESSED=false` to keep raw files.

Generated data files are written to `Reporting_v2/data/jira-epics/`.
Styled HTML report is written to `Reporting_v2/reports/epic-automation-coverage-<timestamp>.html`.
Coverage trend history is written to `Reporting_v2/reports/coverage-history.json`.
The same run also updates `Styling/src/app/data/reportData.ts` with dynamic data used by the styled app.

Optional report filter:

- `REPORT_INCLUDED_STATUSES` (comma-separated, case-insensitive) is optional; when set, only those statuses are included in coverage calculations.
- When not set, all story statuses are included.
- Story and test-case links in the generated HTML use `JIRA_BASE_URL` (and `JIRAKEY` when needed to normalize numeric IDs).
