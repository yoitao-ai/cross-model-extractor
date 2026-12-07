# Cross-model extractor

A Python reference implementation for extracting formula tables from CSV and XLSX files.
Two independent model calls propose a result. Python checks their claims against the original
rows and a catalog before accepting a formula. A third independent call can resolve omissions
or low confidence. The included example runs offline with fictional Harbor Botanical Works data.

The package is available from this repository and has no PyPI release.

## Quick start

Run these commands from the repository root with Python 3.11 or newer.

```sh
uv sync --dev
uv run cross-model-extractor run-sample
uv run pytest -v
uv run ruff check src tests examples
```

With standard pip, run `python -m pip install -e .`, then
`cross-model-extractor run-sample`. To regenerate the fictional inputs, run
`python examples/generate_samples.py`.

The sample writes [examples/output/report.json](examples/output/report.json). It exercises
a standard table, shifted columns, two formulas on one sheet, and conflicting quantities.
The report also records three injected model errors.

## Interactive Audit Report Viewer

`viewer/` is a static page with no build step or external dependencies. Serve the repository
root and open it:

```sh
python3 -m http.server 8000 --bind 127.0.0.1   # then open http://127.0.0.1:8000/viewer/
```

The page loads `examples/output/report.json` automatically. To inspect another run, drag a
`report.json` onto the page or use **Load local report.json**. The viewer shows the batch
summary and cost ledger, each document's decision with its reasons, Models A and B side by
side with the optional Model C recheck, and the source sheet. Selecting an issue or an
accepted formula highlights the cited rows and cells. Citations that point outside the source
are listed without being highlighted. The injected error tests open as full document reports.
Report text is rendered as plain text. Browsers block JavaScript modules on `file://` URLs,
so open the page over HTTP. The viewer reads the data interface in
[the frontend contract](docs/FRONTEND_CONTRACT.md). Its helper tests run with
`node --test viewer/view-model.test.mjs`.

## Run with configured providers

Set `OPENAI_API_KEY` in your environment. Set `OPENAI_BASE_URL` for a compatible Chat
Completions endpoint, including its API prefix if applicable. Use three model IDs supported
by that endpoint. The endpoint receives the source and catalog, so share only files it is
authorized to process. Remote endpoints require HTTPS. Plain HTTP is allowed for
`localhost`, `127.0.0.1`, and `[::1]`.

```sh
cross-model-extractor run inputs/ --catalog catalog.csv \
  --model-a FIRST_MODEL --model-b SECOND_MODEL --model-c RECHECK_MODEL
```

`run` accepts files and directories. It scans immediate children of directories and writes
`output/report.json` by default. Use `--output` to choose another report file. The program
keeps checkpoints alongside the report and reuses completed files when the source, catalog,
models, prompt, and settings match. `--force` reruns the selected files. Use one process per
report path. The report contains source cell values and model responses.

`--threshold` defaults to 85. `--tolerance` defaults to 0.000001 parts on the sum of 100.
To estimate USD cost, pass each model's rates per million input and output tokens, for example
`--price-a 1 4`. Unknown prices and usage are counted separately. Prices are user inputs and
the example rates are illustrative. The CLI exits 1 if a model remains incomplete or a
sample error check fails. A report that calls for human review is a completed outcome.

## Architecture

```mermaid
flowchart TD
    S[CSV or XLSX and catalog] --> V[Check source structure, catalog and totals]
    V -->|Hard failure| H[NEEDS_REVIEW]
    V -->|Source checks pass| A[Run Models A and B independently]
    A -->|Hard failure in an extraction| H
    A -->|Model fails after any allowed retry| I[MODEL_INCOMPLETE]
    A -->|Agreement, confidence and source checks pass| P[AUTO_PASS]
    A -->|Disagreement, low confidence or missing rows| C[Run Model C on the original input]
    C -->|High confidence and agrees with a verified initial result| R[AUTO_PASS_AFTER_RECHECK]
    C -->|Model fails after any allowed retry| I
    C -->|Hard failure or no verified agreement| H
```

- `loader` keeps source sheet names, one-based row numbers, and raw cells. Large named
  reference sheets are omitted from prompts and retained in the report.
- `providers` supplies the offline script adapter and an HTTP adapter using the standard library.
- `verifier` checks evidence by column and row. `reconciler` applies confidence and agreement
  rules using independent requests.
- `pipeline` stores completed documents atomically and reports usage and estimated cost.
  Each transient provider failure gets one retry. An incomplete document is eligible on a later run.

### Supported source layout

Each formula starts on a row labeled `Formula Code`, with its code in the next cell.
A later row identifies one `Item Code` column and one `Parts` column. The component table
ends at `Total` in the item column, at the next formula label, or at the end of the sheet.
Blank rows are permitted. Each formula and component code must match one catalog record by
trimmed, case-insensitive code. The catalog has the header `code,name`.

Parts can be numeric literals or text such as `40%`. XLSX cells using formats such as `0%`
and `0.00%` are converted to parts while the report retains the raw cell value.
Whole-number code cells match the equivalent catalog code. Store codes with leading zeros as text.
Spreadsheet formula expressions are retained as source text. The verifier requires literal
quantities. Sheets named for a catalog, dictionary, lookup, or reference are excluded from
extraction. Prefixes followed by a space, underscore, colon, or hyphen also qualify.
