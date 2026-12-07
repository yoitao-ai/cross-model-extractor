import { describe, expect, it } from 'vitest';

import sampleText from '../../../examples/output/report.json?raw';
import { ReportError, parseReport, validateReport } from './reportSchema';

// Tests mutate freely, so each gets its own untyped copy.
const sample = (): any => JSON.parse(sampleText);

const rejects = (report: unknown, pattern: RegExp) => {
  expect(() => validateReport(report)).toThrow(ReportError);
  expect(() => validateReport(report)).toThrow(pattern);
};

describe('validateReport', () => {
  it('accepts the real sample report', () => {
    const report = parseReport(sampleText);
    expect(report.schema_version).toBe(1);
    expect(report.documents).toHaveLength(4);
    expect(report.injected_errors).toHaveLength(3);
  });

  it('rejects an unsupported schema version', () => {
    rejects({ ...sample(), schema_version: 2 }, /Unsupported schema_version 2/);
    rejects({ ...sample(), schema_version: undefined }, /Unsupported schema_version null/);
  });

  it('rejects missing keys with their paths', () => {
    const report = sample();
    delete report.summary.ledger;
    delete report.documents[0].decision;
    report.injected_errors[0].report.checkpoint_hit = 'no';
    rejects(report, /summary\.ledger must be an object/);
    rejects(report, /documents\[0\]\.decision must be an object/);
    rejects(report, /injected_errors\[0\]\.report\.checkpoint_hit must be a boolean/);
  });

  it('rejects null output formulas before rendering', () => {
    const report = sample();
    report.documents[2].runs[0].output.formulas = null;
    rejects(report, /documents\[2\]\.runs\[0\]\.output\.formulas must be an array/);
  });

  it('rejects NEEDS_REVIEW with a selected role and accepted formulas', () => {
    const report = sample();
    report.documents[0].decision.status = 'NEEDS_REVIEW';
    rejects(report, /documents\[0\]\.decision\.selected_role must be null for NEEDS_REVIEW/);
    rejects(report, /documents\[0\]\.decision\.formulas must be empty for NEEDS_REVIEW/);
  });

  it('rejects a pass without a selected role, or one with no matching run', () => {
    const report = sample();
    report.documents[0].decision.selected_role = null;
    rejects(report, /documents\[0\]\.decision\.selected_role must be set for AUTO_PASS/);
    const other = sample();
    other.documents[0].decision.selected_role = 'C';
    rejects(other, /documents\[0\]\.decision\.selected_role C has no matching run/);
  });

  it.each([
    [(r: ReturnType<typeof sample>) => { r.documents[1].sheets[0].rows[0].cells.A = null; }, /documents\[1\]\.sheets\[0\]\.rows\[0\]\.cells\.A must be a string, number or boolean/],
    [(r: ReturnType<typeof sample>) => { r.documents[1].sheets[0].rows[0].cells.a1 = 'x'; }, /cells has a key "a1" that is not a column letter/],
    [(r: ReturnType<typeof sample>) => { r.documents[0].runs[1].attempts[0].usage = { input_tokens: '5' }; }, /documents\[0\]\.runs\[1\]\.attempts\[0\]\.usage\.input_tokens must be an integer/],
    [(r: ReturnType<typeof sample>) => { r.documents[0].runs[0].checks.hard_failures = [{ code: 'X' }]; }, /checks\.hard_failures\[0\]\.message must be a string/],
    [(r: ReturnType<typeof sample>) => { r.documents[0].decision.formulas[0].components = null; }, /decision\.formulas\[0\]\.components must be an array/],
    [(r: ReturnType<typeof sample>) => { r.documents[3].source_failures = [{ code: 'X', message: 'm', sheet: null, rows: ['4'], cells: [] }]; }, /documents\[3\]\.source_failures\[0\]\.rows\[0\] must be an integer/],
    [(r: ReturnType<typeof sample>) => { r.summary.status_counts = null; }, /summary\.status_counts must be an object/],
    [(r: ReturnType<typeof sample>) => { delete r.summary.status_counts.MODEL_INCOMPLETE; }, /summary\.status_counts\.MODEL_INCOMPLETE must be an integer/],
    [(r: ReturnType<typeof sample>) => { r.documents[0].sheets = null; }, /documents\[0\]\.sheets must be an array/],
    [(r: ReturnType<typeof sample>) => { r.injected_errors[1].report.runs[2].output = { model: 'm', confidence: 90, usage: null }; }, /injected_errors\[1\]\.report\.runs\[2\]\.output\.formulas must be an array/],
  ])('rejects malformed nested field %#', (mutate, pattern) => {
    const report = sample();
    mutate(report);
    rejects(report, pattern);
  });

  it('rejects malformed JSON and non-objects', () => {
    expect(() => parseReport('{"schema_version": 1,')).toThrow(/not valid JSON/);
    expect(() => parseReport('[1]')).toThrow(/must be a JSON object/);
    expect(() => parseReport('null')).toThrow(/must be a JSON object/);
  });
});
