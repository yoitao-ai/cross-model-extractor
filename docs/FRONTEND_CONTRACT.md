# Report viewer contract

The static viewer reads schema version `1` from
[`examples/output/report.json`](../examples/output/report.json). The file is a plain JSON
object. Field names and status strings are case-sensitive. All fields below are present.
Nullable values are JSON `null`. Counts and one-based spreadsheet row numbers are integers.

## Loading

From the repository root, run `cd viewer && npm install && npm run dev` and open the
loopback URL printed by Vite. The React viewer checks the HTTP status and loads the
committed sample as JSON from `/examples/output/report.json`. To inspect a different
report, use the local file picker or drag and drop the report onto the page. The viewer
reads the selected file with `File.text()` and validates it against the same schema.
Only the newest load may replace the report or show an error. If that load fails to
parse or validate, including an unsupported schema version, the viewer keeps the current
report and shows a readable error with the JSON field path when available. Report text
and cells are rendered as plain text. Serve the page over HTTP so the browser can load
its JavaScript modules.

## Object shapes

`T[]` denotes an array. `| null` indicates a nullable value. The status strings are in
[the decision table](#decision-status).

| Object | Fields |
| --- | --- |
| Root | `schema_version: 1`, `summary: Summary`, `documents: Document[]`, `injected_errors: Injection[]` |
| Summary | `total_files: integer`, `processed_files: integer`, `checkpoint_hits: integer`, `status_counts: object`, `ledger: Ledger`, `current_run_ledger: Ledger` |
| Document | `file: string`, `sheets: Sheet[]`, `source_failures: Issue[]`, `runs: Run[]`, `decision: Decision`, `ledger: Ledger`, `checkpoint_hit: boolean` |
| Sheet | `name: string`, `is_reference: boolean`, `rows: Row[]` |
| Row | `number: integer`, `cells: object`, `percentage_columns: string[]` |
| Run | `role: "A" \| "B" \| "C"`, `model: string`, `attempts: Attempt[]`, `output: Output \| null`, `checks: Checks \| null` |
| Attempt | `outcome: "ok" \| "transient_error" \| "error"`, `error: string \| null`, `usage: Usage \| null`, `estimated_cost_usd: number \| null` |
| Output | `model: string`, `confidence: number`, `formulas: Formula[]`, `usage: Usage \| null` |
| Formula | `sheet: string`, `parent_cell: string`, `parent_code: string`, `components: Component[]` |
| Component | `row: integer`, `code: string`, `parts: number` |
| Checks | `passed: boolean`, `hard_failures: Issue[]`, `missing_rows: Issue[]` |
| Issue | `code: string`, `message: string`, `sheet: string \| null`, `rows: integer[]`, `cells: string[]` |
| Decision | `status: Status`, `reasons: string[]`, `selected_role: "A" \| "C" \| null`, `formulas: Formula[]` |
| Usage | `input_tokens: integer`, `output_tokens: integer` |
| Ledger | `attempts: integer`, `input_tokens: integer`, `output_tokens: integer`, `estimated_cost_usd: number`, `unpriced_attempts: integer` |
| Injection | `id: string`, `description: string`, `expected_status: Status`, `expected_issue: string`, `passed: boolean`, `report: Document` |

`file` is the source filename without its directory. XLSX sheets use their original titles.
A CSV sheet uses the filename stem. Blank source rows and empty cells may be absent. Cells
are keyed by column letters such as `A` and `AA` and hold strings, numbers, or booleans.
Dates and times serialize as ISO strings, and durations as strings. Formula cells contain
their original expression when available. XLSX data table formulas are represented by text
describing their range and attributes. For a column in `percentage_columns`, the XLSX raw
numeric value is a fraction, so a cell holding `0.7` represents `70%`.

Source failures may leave `runs` empty. Provider failures leave that run's `output` and
`checks` null. `attempts` is ordered, with the retry directly after a transient error.
The confidence range is 0 to 100 inclusive. `checks.passed` requires both issue lists to
be empty. A missing component can make the extracted subtotal less than 100 when the
remaining claims match a complete and valid source.

## Decision status

| Status | Suggested badge | Meaning |
| --- | --- | --- |
| `AUTO_PASS` | Passed | A and B agree at the configured confidence threshold and their claims pass source checks. |
| `AUTO_PASS_AFTER_RECHECK` | Passed after recheck | C independently agrees with a source-verified initial result and meets the threshold. |
| `NEEDS_REVIEW` | Needs review | A source or extraction failed a hard check, or recheck did not establish verified agreement. |
| `MODEL_INCOMPLETE` | Model incomplete | A required provider did not return a usable answer after the allowed attempts. |

Only the two pass statuses have a populated `decision.formulas` and `selected_role`.
`status_counts` has all four exact status keys, including zero counts. Decision reason codes
include `SOURCE_HARD_FAILURE`, `SOURCE_READ_ERROR`, `MODEL_HARD_FAILURE`,
`INITIAL_MODEL_FAILED`, `INITIAL_CONSENSUS`, `MODEL_DISAGREEMENT`, `LOW_CONFIDENCE`,
`MISSING_SOURCE_ROWS`, `RECHECK_MODEL_FAILED`, `RECHECK_HARD_FAILURE`,
`RECHECK_CONSENSUS`, and `RECHECK_NO_CONSENSUS`.

## Source-row highlighting

Resolve an issue through the exact `sheet` name first. Highlight existing one-based row
numbers from `rows` and individual unqualified A1 addresses from `cells` on that sheet.
For example, `{"sheet":"01_standard","rows":[4],"cells":["C4"]}` highlights row 4 and its
quantity cell. A cell exists only when its row is present and that row's `cells` object has
the column key; `0`, `false`, and `""` are real values. If a model cited a sheet, row, or cell that does not exist, show the issue
and citation without inventing a source row. A null sheet and empty locations are valid for
document-level issues. Accepted formulas link their parent to `parent_cell` and their
components to `row` on the formula's `sheet`.

## Usage and injected errors

`summary.ledger` totals the documents in the report, including checkpoint hits.
`current_run_ledger` totals fresh attempts only. `processed_files` plus
`checkpoint_hits` equals `total_files`. Missing or invalid provider usage is reported as null.
An attempt cost is null if usage or prices are unavailable. Totals sum known token counts
and cost estimates. `unpriced_attempts` is the number of attempts with missing usage or prices.
The offline providers return fictional token counts and use zero rates. A reported estimate
is not a provider invoice.

The three sample injections are `wrong_quantity`, `dropped_component_row`, and
`wrong_parent_code`. Each has a full nested document report. Display its actual decision
from `report.decision.status`, the expected decision and issue, and the `passed` flag.
The flag checks the decision, issue, and model calls, including whether C ran. Injections
are excluded from the main document and usage totals. Regular runs have an empty
`injected_errors` array.
