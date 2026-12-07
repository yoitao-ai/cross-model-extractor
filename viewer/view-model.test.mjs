// Run with: node --test viewer/view-model.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  ReportError,
  attemptTimeline,
  columnLetters,
  columnNumber,
  formatCell,
  formatPercent,
  formulaCitation,
  parseReport,
  recheckState,
  resolveCitation,
  summarizeInjection,
  validateReport,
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

test('converts column letters both ways', () => {
  for (const [letters, number] of [['A', 1], ['Z', 26], ['AA', 27], ['AZ', 52], ['ZZ', 702], ['AAA', 703]]) {
    assert.equal(columnNumber(letters), number);
    assert.equal(columnLetters(number), letters);
  }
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
