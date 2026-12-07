import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import sampleText from '../../../examples/output/report.json?raw';
import type { DocumentReport, Row } from '../types/report';
import { DocumentDetail } from './DocumentDetail';
import { SourceSheetGrid } from './SourceSheetGrid';

const firstDoc = (): DocumentReport => (JSON.parse(sampleText) as { documents: DocumentReport[] }).documents[0]!;

/** "A" for 1, "GS" for 201. */
const letters = (number: number): string => {
  let text = '';
  for (let rest = number; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    text = String.fromCharCode(65 + ((rest - 1) % 26)) + text;
  }
  return text;
};

/** A one-sheet document whose row 2 fills `width` columns, with one source failure citing `cells`. */
function wideDoc(width: number, cells: string[]): DocumentReport {
  const row: Row = { number: 2, cells: {}, percentage_columns: [] };
  for (let number = 1; number <= width; number += 1) row.cells[letters(number)] = number;
  return {
    ...firstDoc(),
    sheets: [{ name: 'Wide', is_reference: false, rows: [row] }],
    source_failures: [{ code: 'WIDE', message: 'Cites far columns.', sheet: 'Wide', rows: [], cells }],
  };
}

const hitCells = (container: HTMLElement) =>
  [...container.querySelectorAll('.hit-cell')].map((node) => node.getAttribute('data-cell'));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe('DocumentDetail', () => {
  it('renders unknown reason codes, even __proto__, as literal text', () => {
    const doc = firstDoc();
    doc.decision.reasons = ['__proto__', 'INITIAL_CONSENSUS', 'NEW_CODE'];
    render(<DocumentDetail doc={doc} />);
    const reasons = within(screen.getByRole('list', { name: 'Decision reasons' })).getAllByRole('listitem');
    expect(reasons.map((node) => node.textContent)).toEqual([
      '__proto____proto__',
      'Models A and B agreeINITIAL_CONSENSUS',
      'NEW_CODENEW_CODE',
    ]);
  });

  it('draws a cited cell in column 201 (GS2) inside the 200-column window', async () => {
    const user = userEvent.setup();
    const { container } = render(<DocumentDetail doc={wideDoc(201, ['GS2'])} />);
    await user.click(screen.getByRole('button', { name: 'Locate source failure WIDE in the source sheet' }));
    expect(hitCells(container)).toEqual(['GS2']);
    expect(screen.getByText('Highlighting 0 row(s) and 1 cell(s) on this sheet.')).toBeInTheDocument();
    expect(screen.getByText('Showing 200 of 201 populated columns; 1 more are not drawn.')).toBeInTheDocument();
    expect(container.querySelector('[data-cell="GR2"]')).toBeNull();
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(container.querySelector('.hit-cell'));
  });

  it('counts only drawn hits when a citation spans more columns than the window', async () => {
    const user = userEvent.setup();
    const cited = Array.from({ length: 201 }, (_, index) => `${letters(index + 1)}2`);
    const { container } = render(<DocumentDetail doc={wideDoc(201, cited)} />);
    await user.click(screen.getByRole('button', { name: 'Locate source failure WIDE in the source sheet' }));
    expect(hitCells(container)).toHaveLength(200);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Highlighting 0 row(s) and 200 cell(s) on this sheet. 1 cited cell(s) are in columns that are not drawn.',
    );
  });
});

describe('SourceSheetGrid', () => {
  it('never marks a cell its own row does not hold, even when the address is cited', () => {
    const doc = firstDoc();
    doc.sheets = [{
      name: 'S',
      is_reference: false,
      rows: [
        { number: 2, cells: { A: 'no B here' }, percentage_columns: [] },
        { number: 3, cells: { B: false }, percentage_columns: [] },
      ],
    }];
    // A hand-built highlight that claims B2 exists, as a stale or bad resolver might.
    const highlight = { sheet: 'S', documentLevel: false, sheetFound: true, rows: [], cells: ['B2', 'B3'], missing: [] };
    const { container } = render(<SourceSheetGrid doc={doc} sheetName="S" onSelectSheet={() => {}} highlight={highlight} />);
    expect(hitCells(container)).toEqual(['B3']);
    expect(container.querySelector('[data-cell="B3"]')).toHaveTextContent('FALSE');
  });
});
