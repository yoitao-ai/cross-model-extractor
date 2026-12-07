import { useId } from 'react';

import { columnNumber, formatCell, parseA1, sheetColumns, type ResolvedCitation } from '../lib/viewModel';
import type { DocumentReport } from '../types/report';
import { SectionTitle, Tag } from './ui/Badges';
import { onTabKeydown } from './ui/tabKeys';

interface SourceSheetGridProps {
  doc: DocumentReport;
  sheetName: string | null;
  onSelectSheet: (name: string) => void;
  highlight: ResolvedCitation | null;
}

/** `drawnCells` counts the cited cells whose column is in the drawn window. */
function gridStatus(resolved: ResolvedCitation | null, onSheet: boolean, drawnCells: number): string {
  if (!resolved) return 'Select Locate on an issue or formula to highlight its source rows and cells.';
  if (resolved.documentLevel && resolved.rows.length === 0 && resolved.cells.length === 0) {
    return 'Document-level citation: nothing to highlight in the grid.';
  }
  if (!resolved.sheetFound) return 'The cited sheet is not in this document, so nothing is highlighted.';
  if (onSheet) {
    const undrawn = resolved.cells.length - drawnCells;
    const note = undrawn > 0 ? ` ${undrawn} cited cell(s) are in columns that are not drawn.` : '';
    return `Highlighting ${resolved.rows.length} row(s) and ${drawnCells} cell(s) on this sheet.${note}`;
  }
  return `The highlighted citation is on another sheet: ${resolved.sheet ?? ''}.`;
}

/**
 * The source sheets as a spreadsheet grid. Only populated columns are drawn,
 * under their original letters; a dashed edge marks skipped empty columns.
 */
export function SourceSheetGrid({ doc, sheetName, onSelectSheet, highlight }: SourceSheetGridProps) {
  const id = useId();
  if (doc.sheets.length === 0) {
    return (
      <section data-region="grid">
        <SectionTitle>Source sheet</SectionTitle>
        <p className="text-sm text-ink-3">No source sheets are recorded.</p>
      </section>
    );
  }
  const sheetIndex = Math.max(0, doc.sheets.findIndex((candidate) => candidate.name === sheetName));
  const sheet = doc.sheets[sheetIndex] ?? doc.sheets[0]!;
  const onSheet = highlight !== null && highlight.sheet === sheet.name;
  const rowHits = new Set(onSheet ? highlight.rows : []);
  const cellHits = new Set(onSheet ? highlight.cells : []);
  // Cited columns stay inside the 200-column window, so a hit is never cut off.
  const citedColumns = [...cellHits].map((address) => parseA1(address)?.column ?? '');
  const { columns, hidden } = sheetColumns(sheet, undefined, citedColumns);
  const drawn = new Set(columns);
  const drawnCells = citedColumns.filter((column) => drawn.has(column)).length;
  const gapBefore = columns.map((column, index) =>
    index > 0 && columnNumber(column) > columnNumber(columns[index - 1]!) + 1);
  const tabId = (index: number) => `${id}-sheet-${index}`;

  return (
    <section data-region="grid" className="min-w-0">
      <SectionTitle>Source sheet</SectionTitle>
      <div role="tablist" aria-label="Source sheets" onKeyDown={onTabKeydown} className="flex gap-1 overflow-x-auto">
        {doc.sheets.map((candidate, index) => {
          const selected = index === sheetIndex;
          return (
            <button
              key={index}
              type="button"
              role="tab"
              id={tabId(index)}
              aria-selected={selected}
              aria-controls={`${id}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onSelectSheet(candidate.name)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-t-md border border-b-0 px-3 py-1.5 font-mono text-sm ${selected ? 'border-rule-strong bg-panel font-semibold text-ink' : 'border-transparent text-ink-2 hover:bg-panel'}`}
            >
              {candidate.name}
              {candidate.is_reference ? <Tag>Reference</Tag> : null}
            </button>
          );
        })}
      </div>
      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={tabId(sheetIndex)}
        className="flex min-w-0 flex-col gap-2 rounded-b-lg rounded-tr-lg border border-rule-strong bg-panel p-3"
      >
        {sheet.is_reference ? (
          <p className="text-xs text-ink-3">Reference sheet: kept in the report and excluded from extraction.</p>
        ) : null}
        <p role="status" className="text-sm text-ink-2">{gridStatus(highlight, onSheet, drawnCells)}</p>
        {hidden > 0 ? (
          <p className="text-xs text-ink-3">{`Showing ${columns.length} of ${columns.length + hidden} populated columns; ${hidden} more are not drawn.`}</p>
        ) : null}
        <div className="max-h-[32rem] overflow-auto rounded border border-rule" data-scroll="grid">
          <table className="sheet-grid">
            <thead>
              <tr>
                <th aria-label="Row" className="corner" />
                {columns.map((column, index) => (
                  <th key={column} scope="col" className={gapBefore[index] ? 'gap-left' : undefined}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((row, rowIndex) => {
                const previous = sheet.rows[rowIndex - 1];
                const classes = [
                  rowHits.has(row.number) ? 'hit-row' : '',
                  previous && row.number > previous.number + 1 ? 'gap-before' : '',
                ].join(' ').trim();
                return (
                  <tr key={row.number} className={classes || undefined} data-row={row.number}>
                    <th scope="row">{row.number}</th>
                    {columns.map((column, index) => {
                      const present = Object.hasOwn(row.cells, column);
                      const value = present ? row.cells[column] : undefined;
                      const cell = formatCell(value, column, row.percentage_columns);
                      const cellClasses = [
                        present && cellHits.has(`${column}${row.number}`) ? 'hit-cell' : '',
                        typeof value === 'number' ? 'numeric' : '',
                        gapBefore[index] ? 'gap-left' : '',
                      ].join(' ').trim();
                      return (
                        <td
                          key={column}
                          className={cellClasses || undefined}
                          title={cell.raw === null ? undefined : `Raw value: ${cell.raw}`}
                          data-cell={`${column}${row.number}`}
                        >
                          {cell.text}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
