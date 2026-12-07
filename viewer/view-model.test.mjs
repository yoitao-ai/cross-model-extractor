// Run with: node --test viewer/view-model.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ReportError, parseReport, validateReport } from './report-schema.mjs';
import {
  attemptTimeline,
  columnNumber,
  createLoader,
  formatCell,
  formatPercent,
  formulaCitation,
  outputExtras,
  recheckState,
  resolveCitation,
  sheetColumns,
  summarizeInjection,
} from './view-model.mjs';

const sampleText = readFileSync(new URL('../examples/output/report.json', import.meta.url), 'utf8');
const sample = () => JSON.parse(sampleText);

const doc = {
  file: 'book.xlsx',
  sheets: [
    {
      name: 'Formulas',
      is_reference: false,
      rows: [
        { number: 2, cells: { A: 'Formula Code', B: 'F-1' }, percentage_columns: [] },
        { number: 4, cells: { A: 'I-1', C: 0.7 }, percentage_columns: ['C'] },
        { number: 5, cells: { A: 'I-2', B: 0, C: false, D: '' }, percentage_columns: [] },
      ],
    },
    { name: 'Catalog', is_reference: true, rows: [{ number: 1, cells: { A: 'code' }, percentage_columns: [] }] },
  ],
  source_failures: [],
  runs: [],
};

test('accepts the sample report', () => {
  const report = parseReport(sampleText);
  assert.equal(report.schema_version, 1);
  assert.equal(report.documents.length, 4);
});

test('rejects an unsupported schema version', () => {
  const report = { ...sample(), schema_version: 2 };
  assert.throws(() => validateReport(report), (error) =>
    error instanceof ReportError && /Unsupported schema_version 2/.test(error.message));
});

test('rejects missing keys with their paths', () => {
  const report = sample();
  delete report.summary.ledger;
  delete report.documents[0].decision;
  report.injected_errors[0].report.checkpoint_hit = 'no';
  assert.throws(() => validateReport(report), (error) => {
    assert.match(error.message, /summary\.ledger must be an object/);
    assert.match(error.message, /documents\[0\]\.decision must be an object/);
    assert.match(error.message, /injected_errors\[0\]\.report\.checkpoint_hit must be a boolean/);
    return true;
  });
});

const rejects = (report, pattern) => assert.throws(() => validateReport(report), (error) =>
  error instanceof ReportError && pattern.test(error.message));

test('rejects null output formulas before rendering', () => {
  const report = sample();
  report.documents[2].runs[0].output.formulas = null;
  rejects(report, /documents\[2\]\.runs\[0\]\.output\.formulas must be an array/);
});

test('rejects NEEDS_REVIEW with a selected role and accepted formulas', () => {
  const report = sample();
  report.documents[0].decision.status = 'NEEDS_REVIEW';
  assert.throws(() => validateReport(report), (error) => {
    assert.match(error.message, /documents\[0\]\.decision\.selected_role must be null for NEEDS_REVIEW/);
    assert.match(error.message, /documents\[0\]\.decision\.formulas must be empty for NEEDS_REVIEW/);
    return true;
  });
});

test('rejects a pass without a selected role, or one with no matching run', () => {
  const report = sample();
  report.documents[0].decision.selected_role = null;
  rejects(report, /documents\[0\]\.decision\.selected_role must be set for AUTO_PASS/);
  const other = sample();
  other.documents[0].decision.selected_role = 'C';
  rejects(other, /documents\[0\]\.decision\.selected_role C has no matching run/);
});

test('rejects malformed nested fields with their paths', () => {
  const cases = [
    [(r) => { r.documents[1].sheets[0].rows[0].cells.A = null; }, /documents\[1\]\.sheets\[0\]\.rows\[0\]\.cells\.A must be a string, number or boolean/],
    [(r) => { r.documents[0].runs[1].attempts[0].usage = { input_tokens: '5' }; }, /documents\[0\]\.runs\[1\]\.attempts\[0\]\.usage\.input_tokens must be an integer/],
    [(r) => { r.documents[0].runs[0].checks.hard_failures = [{ code: 'X' }]; }, /checks\.hard_failures\[0\]\.message must be a string/],
    [(r) => { r.documents[0].decision.formulas[0].components = null; }, /decision\.formulas\[0\]\.components must be an array/],
    [(r) => { r.documents[3].source_failures = [{ code: 'X', message: 'm', sheet: null, rows: ['4'], cells: [] }]; }, /documents\[3\]\.source_failures\[0\]\.rows\[0\] must be an integer/],
    [(r) => { r.summary.status_counts = null; }, /summary\.status_counts must be an object/],
    [(r) => { r.injected_errors[1].report.runs[2].output = { model: 'm', confidence: 90, usage: null }; }, /injected_errors\[1\]\.report\.runs\[2\]\.output\.formulas must be an array/],
  ];
  for (const [mutate, pattern] of cases) {
    const report = sample();
    mutate(report);
    rejects(report, pattern);
  }
});

test('rejects malformed JSON and non-objects', () => {
  assert.throws(() => parseReport('{"schema_version": 1,'), /not valid JSON/);
  assert.throws(() => parseReport('[1]'), /must be a JSON object/);
});

test('formats percentage columns and keeps the raw value', () => {
  assert.equal(formatPercent(0.7), '70%');
  assert.equal(formatPercent(0.07), '7%');
  assert.equal(formatPercent(0.125), '12.5%');
  assert.deepEqual(formatCell(0.7, 'C', ['C']), { text: '70%', raw: '0.7' });
  assert.deepEqual(formatCell(0.7, 'D', ['C']), { text: '0.7', raw: null });
  assert.deepEqual(formatCell('40%', 'C', ['C']), { text: '40%', raw: null });
  assert.deepEqual(formatCell(true, 'A', []), { text: 'TRUE', raw: null });
});

test('converts column letters to numbers', () => {
  for (const [letters, number] of [['A', 1], ['Z', 26], ['AA', 27], ['AZ', 52], ['ZZ', 702], ['AAA', 703], ['XFD', 16384]]) {
    assert.equal(columnNumber(letters), number);
  }
});

test('lists only populated columns, so a far XFD cell stays small', () => {
  const rows = Array.from({ length: 1000 }, (_, index) => ({ number: index + 1, cells: { A: index }, percentage_columns: [] }));
  rows[999].cells.XFD = 'far';
  rows[10].cells.AA = 'wide';
  assert.deepEqual(sheetColumns({ rows }), { columns: ['A', 'AA', 'XFD'], hidden: 0 });
  assert.deepEqual(sheetColumns({ rows }, 2), { columns: ['A', 'AA'], hidden: 1 });
});

test('resolves rows and cells on the exact sheet', () => {
  const resolved = resolveCitation(doc, { sheet: 'Formulas', rows: [4], cells: ['C4'] });
  assert.equal(resolved.sheet, 'Formulas');
  assert.deepEqual(resolved.rows, [4]);
  assert.deepEqual(resolved.cells, ['C4']);
  assert.deepEqual(resolved.missing, []);
});

test('does not match a sheet by case or prefix', () => {
  const resolved = resolveCitation(doc, { sheet: 'formulas', rows: [4], cells: ['C4'] });
  assert.equal(resolved.sheetFound, false);
  assert.deepEqual(resolved.rows, []);
  assert.deepEqual(resolved.cells, []);
  assert.deepEqual(resolved.missing.map((item) => item.kind), ['sheet', 'row', 'cell']);
});

test('treats a null sheet as a document-level citation', () => {
  const resolved = resolveCitation(doc, { sheet: null, rows: [], cells: [] });
  assert.equal(resolved.documentLevel, true);
  assert.equal(resolved.sheet, null);
  assert.deepEqual(resolved.missing, []);
});

test('reports missing rows and cells without inventing them', () => {
  const resolved = resolveCitation(doc, {
    sheet: 'Formulas',
    rows: [3, 4, 99],
    cells: ['C3', 'Z4', 'C4', 'Formulas!C4', 'c4'],
  });
  assert.deepEqual(resolved.rows, [4]);
  assert.deepEqual(resolved.cells, ['C4']);
  assert.deepEqual(resolved.missing.map((item) => item.label),
    ['Row 3', 'Row 99', 'Cell C3', 'Cell Z4', 'Cell Formulas!C4', 'Cell c4']);
});

test('checks each cell on its own row, not the widest row', () => {
  // C exists on row 4, but row 2 has no C key, so C2 is a blank cell.
  const resolved = resolveCitation(doc, { sheet: 'Formulas', rows: [], cells: ['B2', 'C2'] });
  assert.deepEqual(resolved.cells, ['B2']);
  assert.deepEqual(resolved.missing.map((item) => item.label), ['Cell C2']);
});

test('treats 0, false and empty strings as existing cells', () => {
  const resolved = resolveCitation(doc, { sheet: 'Formulas', rows: [5], cells: ['B5', 'C5', 'D5', 'E5'] });
  assert.deepEqual(resolved.rows, [5]);
  assert.deepEqual(resolved.cells, ['B5', 'C5', 'D5']);
  assert.deepEqual(resolved.missing.map((item) => item.label), ['Cell E5']);
});

test('keeps a valid row and lists a missing cell in the same citation', () => {
  const resolved = resolveCitation(doc, { sheet: 'Formulas', rows: [2, 4], cells: ['B2', 'C2', 'C4'] });
  assert.deepEqual(resolved.rows, [2, 4]);
  assert.deepEqual(resolved.cells, ['B2', 'C4']);
  assert.deepEqual(resolved.missing, [{ kind: 'cell', label: 'Cell C2' }]);
});

test('links an accepted formula to its parent cell and component rows', () => {
  const formula = sample().documents[0].decision.formulas[0];
  const citation = formulaCitation(formula);
  assert.deepEqual(citation, { sheet: '01_standard', rows: [4, 5, 6], cells: ['B2'] });
  const resolved = resolveCitation(sample().documents[0], citation);
  assert.deepEqual(resolved.rows, [4, 5, 6]);
  assert.deepEqual(resolved.cells, ['B2']);
});

test('flags the retry that follows a transient error', () => {
  const run = {
    role: 'A',
    attempts: [
      { outcome: 'transient_error', error: 'timeout', usage: null, estimated_cost_usd: null },
      { outcome: 'ok', error: null, usage: { input_tokens: 5, output_tokens: 2 }, estimated_cost_usd: 0 },
    ],
  };
  assert.deepEqual(attemptTimeline(run).map((attempt) => attempt.retry), [false, true]);
});

test('explains when Model C ran or was skipped', () => {
  const report = sample();
  assert.equal(recheckState(report.documents[1]).ran, true);
  assert.deepEqual(recheckState(report.documents[1]).triggers, ['LOW_CONFIDENCE']);
  const skipped = recheckState(report.injected_errors[0].report);
  assert.equal(skipped.ran, false);
  assert.equal(skipped.skippedOnHardFailure, true);
  assert.match(recheckState(report.documents[0]).note, /Not needed/);
});

test('summarizes the sample injected error tests', () => {
  const summaries = sample().injected_errors.map(summarizeInjection);
  assert.deepEqual(summaries.map((item) => [item.id, item.actualStatus, item.modelCRan, item.issueObserved, item.passed]), [
    ['wrong_quantity', 'NEEDS_REVIEW', false, true, true],
    ['dropped_component_row', 'AUTO_PASS_AFTER_RECHECK', true, true, true],
    ['wrong_parent_code', 'NEEDS_REVIEW', false, true, true],
  ]);
});

test('keeps HTML-like report strings raw as data', () => {
  const payload = '<img src=x onerror=alert(1)>';
  const injection = sample().injected_errors[0];
  injection.id = payload;
  injection.description = `<script>${payload}</script>`;
  const summary = summarizeInjection(injection);
  assert.equal(summary.id, payload);
  assert.equal(summary.description, `<script>${payload}</script>`);
  assert.deepEqual(formatCell(payload, 'A', []), { text: payload, raw: null });
  const resolved = resolveCitation(doc, { sheet: payload, rows: [], cells: [payload] });
  assert.equal(resolved.missing[1].label, `Cell ${payload}`);
});

test('only the newest load changes the page, whatever order loads finish in', async () => {
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  const seen = [];
  const startLoad = createLoader({
    onReport: (report, context) => seen.push(['report', report, context.label]),
    onError: (error, context) => seen.push(['error', error.message, context.label]),
  });

  // A slow sample fetch, then a local file that finishes first.
  const sampleLoad = deferred();
  const first = startLoad(() => sampleLoad.promise, { label: 'sample' });
  const second = startLoad(async () => 'fresh', { label: 'fresh.json' });
  await second;
  sampleLoad.resolve('sample');
  await first;
  assert.deepEqual(seen, [['report', 'fresh', 'fresh.json']]);

  // A late failure of an older load does not show an error over a newer report.
  seen.length = 0;
  const failing = deferred();
  const third = startLoad(() => failing.promise, { label: 'sample' });
  const fourth = startLoad(async () => 'newer', { label: 'newer.json' });
  await fourth;
  failing.reject(new Error('HTTP 404'));
  await third;
  assert.deepEqual(seen, [['report', 'newer', 'newer.json']]);

  // Two file reads finishing out of order: the later pick wins, and its error is shown.
  seen.length = 0;
  const older = deferred();
  const newer = deferred();
  const a = startLoad(() => older.promise, { label: 'a.json' });
  const b = startLoad(() => newer.promise, { label: 'b.json' });
  newer.reject(new Error('bad b'));
  await b;
  older.resolve('a');
  await a;
  assert.deepEqual(seen, [['error', 'bad b', 'b.json']]);
});

test('shows output model and usage only when they add information', () => {
  const ok = { outcome: 'ok', error: null, usage: { input_tokens: 5, output_tokens: 2 }, estimated_cost_usd: 0 };
  const output = { model: 'm-1', confidence: 90, formulas: [], usage: { input_tokens: 5, output_tokens: 2 } };
  assert.deepEqual(outputExtras({ model: 'm-1', attempts: [ok], output }), { model: null, usage: null });
  assert.deepEqual(outputExtras({ model: 'alias', attempts: [ok], output: { ...output, usage: { input_tokens: 9, output_tokens: 2 } } }),
    { model: 'm-1', usage: { input_tokens: 9, output_tokens: 2 } });
  assert.deepEqual(outputExtras({ model: 'm-1', attempts: [{ ...ok, usage: null }], output }).usage, output.usage);
  assert.deepEqual(outputExtras({ model: 'm-1', attempts: [], output: null }), { model: null, usage: null });
});
