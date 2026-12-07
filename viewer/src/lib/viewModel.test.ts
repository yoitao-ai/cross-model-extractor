import { describe, expect, it } from 'vitest';

import sampleText from '../../../examples/output/report.json?raw';
import type { DocumentReport, Report, Row } from '../types/report';
import {
  attemptTimeline,
  columnNumber,
  formatCell,
  formatPercent,
  formulaCitation,
  outputExtras,
  reasonLabel,
  recheckState,
  resolveCitation,
  rowIndex,
  sheetColumns,
  summarizeInjection,
} from './viewModel';

const sample = (): Report => JSON.parse(sampleText) as Report;

const doc: Pick<DocumentReport, 'sheets'> = {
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
};

describe('formatting', () => {
  it('formats percentage columns and keeps the raw value for a tooltip', () => {
    expect(formatPercent(0.55)).toBe('55%');
    expect(formatPercent(0.7)).toBe('70%');
    expect(formatPercent(0.07)).toBe('7%');
    expect(formatPercent(0.125)).toBe('12.5%');
    expect(formatCell(0.55, 'C', ['C'])).toEqual({ text: '55%', raw: '0.55' });
    expect(formatCell(0.7, 'D', ['C'])).toEqual({ text: '0.7', raw: null });
    expect(formatCell('40%', 'C', ['C'])).toEqual({ text: '40%', raw: null });
    expect(formatCell(true, 'A', [])).toEqual({ text: 'TRUE', raw: null });
    expect(formatCell(0, 'A', [])).toEqual({ text: '0', raw: null });
    expect(formatCell(undefined, 'A', [])).toEqual({ text: '', raw: null });
  });
});

describe('spreadsheet columns', () => {
  it('converts column letters to numbers', () => {
    for (const [letters, number] of [['A', 1], ['Z', 26], ['AA', 27], ['AZ', 52], ['ZZ', 702], ['AAA', 703], ['XFD', 16384]] as const) {
      expect(columnNumber(letters)).toBe(number);
    }
  });

  it('lists only populated columns, so a far XFD cell stays small', () => {
    const rows: Row[] = Array.from({ length: 1000 }, (_, index) => ({ number: index + 1, cells: { A: index }, percentage_columns: [] }));
    rows[999]!.cells.XFD = 'far';
    rows[10]!.cells.AA = 'wide';
    rows[20]!.cells.B = 'near';
    expect(sheetColumns({ rows })).toEqual({ columns: ['A', 'B', 'AA', 'XFD'], hidden: 0 });
    expect(sheetColumns({ rows }, 2)).toEqual({ columns: ['A', 'B'], hidden: 2 });
  });

  it('keeps cited columns inside the capped window, still in column order', () => {
    const rows: Row[] = [{ number: 1, cells: { A: 1, B: 2, C: 3, XFD: 4 }, percentage_columns: [] }];
    expect(sheetColumns({ rows }, 2, ['XFD'])).toEqual({ columns: ['A', 'XFD'], hidden: 2 });
    expect(sheetColumns({ rows }, 2, ['XFD', 'C', 'B'])).toEqual({ columns: ['C', 'XFD'], hidden: 2 });
    // A blank cited column is not drawn; the window fills from the left.
    expect(sheetColumns({ rows }, 2, ['Z'])).toEqual({ columns: ['A', 'B'], hidden: 2 });
  });

  it('caps a sheet with every column populated at 200 columns', () => {
    const cells: Row['cells'] = {};
    for (let number = 1; number <= 16384; number += 1) {
      let letters = '';
      for (let rest = number; rest > 0; rest = Math.floor((rest - 1) / 26)) {
        letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
      }
      cells[letters] = number;
    }
    const { columns, hidden } = sheetColumns({ rows: [{ number: 1, cells, percentage_columns: [] }] });
    expect(columns).toHaveLength(200);
    expect(columns.slice(0, 3)).toEqual(['A', 'B', 'C']);
    expect(columns.at(-1)).toBe('GR');
    expect(hidden).toBe(16384 - 200);
  });
});

describe('reasonLabel', () => {
  it('labels known codes and returns any other code, even __proto__, as a string', () => {
    expect(reasonLabel('LOW_CONFIDENCE')).toBe('Confidence below threshold');
    expect(reasonLabel('__proto__')).toBe('__proto__');
    expect(reasonLabel('toString')).toBe('toString');
    expect(reasonLabel('NEW_CODE')).toBe('NEW_CODE');
  });
});

describe('resolveCitation', () => {
  it('indexes a sheet once and reuses it for every citation', () => {
    const sheet = doc.sheets[0]!;
    expect(rowIndex(sheet)).toBe(rowIndex(sheet));
    expect(rowIndex(sheet).get(4)?.cells.A).toBe('I-1');
  });

  it('resolves rows and cells on the exact sheet', () => {
    const resolved = resolveCitation(doc, { sheet: 'Formulas', rows: [4], cells: ['C4'] });
    expect(resolved).toMatchObject({ sheet: 'Formulas', rows: [4], cells: ['C4'], missing: [] });
  });

  it('does not match a sheet by case or prefix', () => {
    const resolved = resolveCitation(doc, { sheet: 'formulas', rows: [4], cells: ['C4'] });
    expect(resolved.sheetFound).toBe(false);
    expect(resolved.rows).toEqual([]);
    expect(resolved.cells).toEqual([]);
    expect(resolved.missing.map((item) => item.kind)).toEqual(['sheet', 'row', 'cell']);
  });

  it('treats a null sheet as a document-level citation', () => {
    const resolved = resolveCitation(doc, { sheet: null, rows: [], cells: [] });
    expect(resolved).toMatchObject({ documentLevel: true, sheet: null, missing: [] });
  });

  it('reports missing rows and cells without inventing them', () => {
    const resolved = resolveCitation(doc, {
      sheet: 'Formulas',
      rows: [3, 4, 99],
      cells: ['C3', 'Z4', 'C4', 'Formulas!C4', 'c4'],
    });
    expect(resolved.rows).toEqual([4]);
    expect(resolved.cells).toEqual(['C4']);
    expect(resolved.missing.map((item) => item.label))
      .toEqual(['Row 3', 'Row 99', 'Cell C3', 'Cell Z4', 'Cell Formulas!C4', 'Cell c4']);
  });

  it('checks each cell on its own row with Object.hasOwn, not the widest row', () => {
    // C exists on row 4, but row 2 has no C key, so C2 is a blank cell.
    const resolved = resolveCitation(doc, { sheet: 'Formulas', rows: [], cells: ['B2', 'C2'] });
    expect(resolved.cells).toEqual(['B2']);
    expect(resolved.missing.map((item) => item.label)).toEqual(['Cell C2']);
  });

  it('treats 0, false and empty strings as existing cells', () => {
    const resolved = resolveCitation(doc, { sheet: 'Formulas', rows: [5], cells: ['B5', 'C5', 'D5', 'E5'] });
    expect(resolved.rows).toEqual([5]);
    expect(resolved.cells).toEqual(['B5', 'C5', 'D5']);
    expect(resolved.missing.map((item) => item.label)).toEqual(['Cell E5']);
  });

  it('keeps a valid row and lists a missing cell in the same citation', () => {
    const resolved = resolveCitation(doc, { sheet: 'Formulas', rows: [2, 4], cells: ['B2', 'C2', 'C4'] });
    expect(resolved.rows).toEqual([2, 4]);
    expect(resolved.cells).toEqual(['B2', 'C4']);
    expect(resolved.missing).toEqual([{ kind: 'cell', label: 'Cell C2' }]);
  });

  it('links an accepted formula to its parent cell and component rows', () => {
    const first = sample().documents[0]!;
    const citation = formulaCitation(first.decision.formulas[0]!);
    expect(citation).toEqual({ sheet: '01_standard', rows: [4, 5, 6], cells: ['B2'] });
    expect(resolveCitation(first, citation)).toMatchObject({ rows: [4, 5, 6], cells: ['B2'] });
  });

  it('keeps HTML-like report strings raw as data', () => {
    const payload = '<img src=x onerror=alert(1)>';
    expect(formatCell(payload, 'A', [])).toEqual({ text: payload, raw: null });
    const resolved = resolveCitation(doc, { sheet: payload, rows: [], cells: [payload] });
    expect(resolved.missing[1]?.label).toBe(`Cell ${payload}`);
  });
});

describe('runs and injections', () => {
  it('flags the retry that follows a transient error', () => {
    const timeline = attemptTimeline({
      attempts: [
        { outcome: 'transient_error', error: 'timeout', usage: null, estimated_cost_usd: null },
        { outcome: 'ok', error: null, usage: { input_tokens: 5, output_tokens: 2 }, estimated_cost_usd: 0 },
      ],
    });
    expect(timeline.map((attempt) => attempt.retry)).toEqual([false, true]);
  });

  it('explains when Model C ran or was skipped', () => {
    const report = sample();
    const ran = recheckState(report.documents[1]!);
    expect(ran.ran).toBe(true);
    expect(ran.ran && ran.triggers).toEqual(['LOW_CONFIDENCE']);
    const skipped = recheckState(report.injected_errors[0]!.report);
    expect(skipped).toMatchObject({ ran: false, skippedOnHardFailure: true });
    expect(recheckState(report.documents[0]!).note).toMatch(/Not needed/);
  });

  it('summarizes the sample injected error tests', () => {
    const summaries = sample().injected_errors.map(summarizeInjection);
    expect(summaries.map((item) => [item.id, item.actualStatus, item.modelCRan, item.issueObserved, item.passed])).toEqual([
      ['wrong_quantity', 'NEEDS_REVIEW', false, true, true],
      ['dropped_component_row', 'AUTO_PASS_AFTER_RECHECK', true, true, true],
      ['wrong_parent_code', 'NEEDS_REVIEW', false, true, true],
    ]);
  });

  it('shows output model and usage only when they add information', () => {
    const ok = { outcome: 'ok' as const, error: null, usage: { input_tokens: 5, output_tokens: 2 }, estimated_cost_usd: 0 };
    const output = { model: 'm-1', confidence: 90, formulas: [], usage: { input_tokens: 5, output_tokens: 2 } };
    expect(outputExtras({ model: 'm-1', attempts: [ok], output })).toEqual({ model: null, usage: null });
    expect(outputExtras({ model: 'alias', attempts: [ok], output: { ...output, usage: { input_tokens: 9, output_tokens: 2 } } }))
      .toEqual({ model: 'm-1', usage: { input_tokens: 9, output_tokens: 2 } });
    expect(outputExtras({ model: 'm-1', attempts: [{ ...ok, usage: null }], output }).usage).toEqual(output.usage);
    expect(outputExtras({ model: 'm-1', attempts: [], output: null })).toEqual({ model: null, usage: null });
  });
});
