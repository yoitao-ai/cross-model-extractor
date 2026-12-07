import { createContext, useContext, type ReactNode } from 'react';

import {
  formulaCitation,
  hasLocation,
  resolveCitation,
  type Citation,
  type ResolvedCitation,
} from '../../lib/viewModel';
import type { DocumentReport, Formula, Issue } from '../../types/report';
import { Mono } from './Badges';

export interface Highlight {
  key: string;
  resolved: ResolvedCitation;
}

interface CitationContextValue {
  doc: DocumentReport;
  highlight: Highlight | null;
  cite: (key: string, resolved: ResolvedCitation) => void;
}

/** Shared by everything inside one document detail: which citation is highlighted. */
export const CitationContext = createContext<CitationContextValue | null>(null);

function useCitation(): CitationContextValue {
  const value = useContext(CitationContext);
  if (!value) throw new Error('Citation components must be used inside a document detail.');
  return value;
}

export type CitationTone = 'hard' | 'missing' | 'formula' | 'extracted';

const TONE_EDGE: Record<CitationTone, string> = {
  hard: 'border-l-incomplete',
  missing: 'border-l-review',
  formula: 'border-l-pass',
  extracted: 'border-l-rule-strong',
};

const locClass = (found: boolean) =>
  `rounded px-1.5 py-px text-xs ${found ? 'bg-paper text-ink-2 ring-1 ring-rule' : 'bg-incomplete-bg text-incomplete line-through decoration-incomplete/60'}`;

interface CitationItemProps {
  citationKey: string;
  citation: Citation;
  tone: CitationTone;
  /** Accessible name of what is located, such as "Model A MISSING_ROW". */
  label: string;
  title: ReactNode;
  detail?: ReactNode;
}

/**
 * An issue or formula with its location. When it cites anything, a Locate
 * button highlights the cited rows and cells in the source grid. The button
 * sits outside any table, so a formula's table keeps its table semantics.
 */
export function CitationItem({ citationKey, citation, tone, label, title, detail }: CitationItemProps) {
  const { doc, highlight, cite } = useCitation();
  const resolved = resolveCitation(doc, citation);
  const locatable = hasLocation(citation);
  const active = locatable && highlight?.key === citationKey;
  return (
    <div
      className={`min-w-0 rounded-md border border-l-4 border-rule bg-panel p-3 ${TONE_EDGE[tone]} ${active ? 'ring-2 ring-hit-edge' : ''}`}
      data-active={active || undefined}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 [overflow-wrap:anywhere]">{title}</div>
        {locatable ? (
          <button
            type="button"
            className={`shrink-0 rounded border px-2.5 py-1 text-xs font-semibold transition-colors ${active ? 'border-hit-edge bg-hit-cell text-ink' : 'border-rule-strong bg-panel text-accent hover:bg-accent-soft'}`}
            aria-pressed={active}
            aria-label={`Locate ${label} in the source sheet`}
            onClick={() => cite(citationKey, resolved)}
          >
            Locate
          </button>
        ) : null}
      </div>
      {detail}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {resolved.documentLevel
          ? <span className={locClass(true)}>Document-level</span>
          : <span className={locClass(resolved.sheetFound)}>{citation.sheet}</span>}
        {citation.rows.map((row, index) => (
          <Mono key={`row-${index}`} className={locClass(resolved.rows.includes(row))}>{`row ${row}`}</Mono>
        ))}
        {citation.cells.map((cell, index) => (
          <Mono key={`cell-${index}`} className={locClass(resolved.cells.includes(cell))}>{cell}</Mono>
        ))}
      </div>
      {resolved.missing.length > 0 ? (
        <p className="mt-2 text-xs font-medium text-incomplete [overflow-wrap:anywhere]">
          {`Not in source: ${resolved.missing.map((item) => item.label).join(', ')}`}
        </p>
      ) : null}
    </div>
  );
}

interface IssueListProps {
  issues: Issue[];
  keyPrefix: string;
  tone: CitationTone;
  owner: string;
}

export function IssueList({ issues, keyPrefix, tone, owner }: IssueListProps) {
  return (
    <ul className="grid gap-2">
      {issues.map((issue, index) => (
        <li key={index}>
          <CitationItem
            citationKey={`${keyPrefix}:${index}`}
            citation={issue}
            tone={tone}
            label={`${owner}${issue.code}`}
            title={(
              <span className="flex flex-col gap-0.5">
                <Mono className="font-semibold text-ink">{issue.code}</Mono>
                <span className="text-ink-2">{issue.message}</span>
              </span>
            )}
          />
        </li>
      ))}
    </ul>
  );
}

interface FormulaItemProps {
  formula: Formula;
  citationKey: string;
  tone?: CitationTone;
  owner: string;
}

export function FormulaItem({ formula, citationKey, tone = 'formula', owner }: FormulaItemProps) {
  const total = formula.components.reduce((sum, component) => sum + component.parts, 0);
  return (
    <CitationItem
      citationKey={citationKey}
      citation={formulaCitation(formula)}
      tone={tone}
      label={`${owner}formula ${formula.parent_code} at ${formula.parent_cell}`}
      title={(
        <span className="flex flex-wrap items-baseline gap-x-2">
          <Mono className="font-semibold text-ink">{formula.parent_code}</Mono>
          <span className="text-xs text-ink-3">at <Mono>{formula.parent_cell}</Mono></span>
        </span>
      )}
      detail={(
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-rule text-left text-[11px] uppercase tracking-wider text-ink-3">
                <th className="py-1 pr-3 font-semibold">Row</th>
                <th className="py-1 pr-3 font-semibold">Component</th>
                <th className="py-1 text-right font-semibold">Parts</th>
              </tr>
            </thead>
            <tbody>
              {formula.components.map((component, index) => (
                <tr key={index} className="border-b border-rule/60">
                  <td className="py-1 pr-3 font-mono tabular-nums">{component.row}</td>
                  <td className="py-1 pr-3 font-mono [overflow-wrap:anywhere]">{component.code}</td>
                  <td className="py-1 text-right font-mono tabular-nums">{component.parts}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={2} className="pt-1">Total</td>
                <td className="pt-1 text-right font-mono tabular-nums">{Number(total.toPrecision(12))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    />
  );
}
