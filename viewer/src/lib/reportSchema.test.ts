import { describe, expect, it } from 'vitest';

import sampleText from '../../../examples/output/report.json?raw';
import type { Report } from '../types/report';
import { ReportError, parseReport, validateReport } from './reportSchema';

// Each test gets its own typed copy. Fields are broken on purpose through
// `set` and `drop`, so the invalid values never have to fit the Report type.
const sample = (): Report => JSON.parse(sampleText) as Report;
const set = (target: object, key: string, value: unknown) => {
  (target as Record<string, unknown>)[key] = value;
};
const drop = (target: object, key: string) => {
  delete (target as Record<string, unknown>)[key];
};

const rejects = (report: unknown, pattern: RegExp) => {
  expect(() => validateReport(report)).toThrow(ReportError);
  expect(() => validateReport(report)).toThrow(pattern);
};

type Mutation = [name: string, mutate: (report: Report) => void, pattern: RegExp];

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
    drop(report.summary, 'ledger');
    drop(report.documents[0]!, 'decision');
    set(report.injected_errors[0]!.report, 'checkpoint_hit', 'no');
    rejects(report, /summary\.ledger must be an object/);
    rejects(report, /documents\[0\]\.decision must be an object/);
    rejects(report, /injected_errors\[0\]\.report\.checkpoint_hit must be a boolean/);
  });

  it('rejects null output formulas before rendering', () => {
    const report = sample();
    set(report.documents[2]!.runs[0]!.output!, 'formulas', null);
    rejects(report, /documents\[2\]\.runs\[0\]\.output\.formulas must be an array/);
  });

  it('rejects NEEDS_REVIEW with a selected role and accepted formulas', () => {
    const report = sample();
    report.documents[0]!.decision.status = 'NEEDS_REVIEW';
    rejects(report, /documents\[0\]\.decision\.selected_role must be null for NEEDS_REVIEW/);
    rejects(report, /documents\[0\]\.decision\.formulas must be empty for NEEDS_REVIEW/);
  });

  // Document 0 is AUTO_PASS from A; document 1 is AUTO_PASS_AFTER_RECHECK from C.
  it.each<Mutation>([
    ['a pass without a selected role', (r) => { r.documents[0]!.decision.selected_role = null; }, /documents\[0\]\.decision\.selected_role must be A for AUTO_PASS/],
    ['AUTO_PASS selecting C', (r) => { r.documents[0]!.decision.selected_role = 'C'; }, /documents\[0\]\.decision\.selected_role must be A for AUTO_PASS\./],
    ['a recheck pass selecting A', (r) => { r.documents[1]!.decision.selected_role = 'A'; }, /documents\[1\]\.decision\.selected_role must be C for AUTO_PASS_AFTER_RECHECK/],
    ['a pass with no accepted formulas', (r) => { r.documents[0]!.decision.formulas = []; }, /documents\[0\]\.decision\.formulas must not be empty for AUTO_PASS/],
    ['a pass whose run is absent', (r) => { r.documents[1]!.runs = r.documents[1]!.runs.filter((run) => run.role !== 'C'); }, /documents\[1\]\.decision\.selected_role C has no matching run/],
    ['a pass whose run has no output', (r) => { r.documents[0]!.runs[0]!.output = null; r.documents[0]!.runs[0]!.checks = null; }, /documents\[0\]\.decision\.selected_role A points to a run with no output/],
    ['a pass whose run has no checks', (r) => { r.documents[0]!.runs[0]!.checks = null; }, /documents\[0\]\.decision\.selected_role A points to a run that did not pass source checks/],
    ['a pass whose run failed checks', (r) => {
      const checks = r.documents[0]!.runs[0]!.checks!;
      checks.passed = false;
      checks.hard_failures = [{ code: 'X', message: 'm', sheet: null, rows: [], cells: [] }];
    }, /documents\[0\]\.decision\.selected_role A points to a run that did not pass source checks/],
  ])('rejects %s', (_name, mutate, pattern) => {
    const report = sample();
    mutate(report);
    rejects(report, pattern);
  });

  it.each<Mutation>([
    ['a repeated row number', (r) => { r.documents[0]!.sheets[0]!.rows[1]!.number = 1; }, /documents\[0\]\.sheets\[0\]\.rows\[1\]\.number 1 repeats an earlier row/],
    ['row number 0', (r) => { r.documents[0]!.sheets[0]!.rows[0]!.number = 0; }, /documents\[0\]\.sheets\[0\]\.rows\[0\]\.number must be a positive integer/],
    ['a negative row number', (r) => { r.documents[0]!.sheets[0]!.rows[0]!.number = -1; }, /rows\[0\]\.number must be a positive integer/],
    ['confidence above 100', (r) => { r.documents[0]!.runs[0]!.output!.confidence = 100.5; }, /documents\[0\]\.runs\[0\]\.output\.confidence must be a number from 0 to 100/],
    ['negative confidence', (r) => { r.documents[0]!.runs[1]!.output!.confidence = -1; }, /documents\[0\]\.runs\[1\]\.output\.confidence must be a number from 0 to 100/],
    ['checks passed with a hard failure', (r) => {
      r.documents[0]!.runs[1]!.checks!.hard_failures = [{ code: 'X', message: 'm', sheet: null, rows: [], cells: [] }];
    }, /documents\[0\]\.runs\[1\]\.checks\.passed must be true exactly when both issue lists are empty/],
    ['checks failed with no issues', (r) => { r.documents[0]!.runs[1]!.checks!.passed = false; }, /documents\[0\]\.runs\[1\]\.checks\.passed must be true exactly when/],
    ['a negative ledger count', (r) => { r.summary.ledger.attempts = -1; }, /summary\.ledger\.attempts must be a non-negative integer/],
    ['negative usage tokens', (r) => { r.documents[0]!.runs[0]!.attempts[0]!.usage = { input_tokens: -5, output_tokens: 1 }; }, /attempts\[0\]\.usage\.input_tokens must be a non-negative integer/],
    ['a negative status count', (r) => { r.summary.status_counts.NEEDS_REVIEW = -1; }, /summary\.status_counts\.NEEDS_REVIEW must be a non-negative integer/],
    ['a negative file count', (r) => { r.summary.total_files = -1; }, /summary\.total_files must be a non-negative integer/],
  ])('rejects %s', (_name, mutate, pattern) => {
    const report = sample();
    mutate(report);
    rejects(report, pattern);
  });

  it('accepts confidence at both ends of the range and zero counts', () => {
    const report = sample();
    report.documents[0]!.runs[0]!.output!.confidence = 100;
    report.documents[0]!.runs[1]!.output!.confidence = 0;
    report.summary.ledger.unpriced_attempts = 0;
    expect(validateReport(report)).toBe(report);
  });

  it.each<Mutation>([
    ['a null cell', (r) => { set(r.documents[1]!.sheets[0]!.rows[0]!.cells, 'A', null); }, /documents\[1\]\.sheets\[0\]\.rows\[0\]\.cells\.A must be a string, number or boolean/],
    ['a lowercase cell key', (r) => { r.documents[1]!.sheets[0]!.rows[0]!.cells.a1 = 'x'; }, /cells has a key "a1" that is not a column letter/],
    ['string usage tokens', (r) => { set(r.documents[0]!.runs[1]!.attempts[0]!, 'usage', { input_tokens: '5' }); }, /documents\[0\]\.runs\[1\]\.attempts\[0\]\.usage\.input_tokens must be a non-negative integer/],
    ['an issue without a message', (r) => { set(r.documents[0]!.runs[0]!.checks!, 'hard_failures', [{ code: 'X' }]); }, /checks\.hard_failures\[0\]\.message must be a string/],
    ['null formula components', (r) => { set(r.documents[0]!.decision.formulas[0]!, 'components', null); }, /decision\.formulas\[0\]\.components must be an array/],
    ['a string issue row', (r) => { set(r.documents[3]!, 'source_failures', [{ code: 'X', message: 'm', sheet: null, rows: ['4'], cells: [] }]); }, /documents\[3\]\.source_failures\[0\]\.rows\[0\] must be an integer/],
    ['null status counts', (r) => { set(r.summary, 'status_counts', null); }, /summary\.status_counts must be an object/],
    ['a missing status count', (r) => { drop(r.summary.status_counts, 'MODEL_INCOMPLETE'); }, /summary\.status_counts\.MODEL_INCOMPLETE must be a non-negative integer/],
    ['null sheets', (r) => { set(r.documents[0]!, 'sheets', null); }, /documents\[0\]\.sheets must be an array/],
    ['an output without formulas', (r) => { set(r.injected_errors[1]!.report.runs[2]!, 'output', { model: 'm', confidence: 90, usage: null }); }, /injected_errors\[1\]\.report\.runs\[2\]\.output\.formulas must be an array/],
  ])('rejects malformed nested field: %s', (_name, mutate, pattern) => {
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
