import { useState } from 'react';

import { formatInteger, ledgerRows } from '../lib/viewModel';
import { STATUSES, type Summary } from '../types/report';
import { StatusBadge } from './ui/Badges';

type LedgerMode = 'all' | 'current';

const LEDGER_MODES: [LedgerMode, string][] = [['all', 'All documents'], ['current', 'This run only']];

const Eyebrow = ({ children }: { children: string }) => (
  <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">{children}</h2>
);

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-xs text-ink-2">{label}</span>
      <span className="font-serif text-3xl font-semibold tabular-nums leading-tight">{formatInteger(value)}</span>
      {hint ? <span className="text-xs text-ink-3">{hint}</span> : null}
    </div>
  );
}

/** Batch counts, decision counts and the cost ledger with its scope toggle. */
export function SummaryStrip({ summary }: { summary: Summary }) {
  const [mode, setMode] = useState<LedgerMode>('all');
  const ledger = mode === 'current' ? summary.current_run_ledger : summary.ledger;
  return (
    <section
      aria-label="Batch summary"
      className="grid gap-px overflow-hidden rounded-lg border border-rule-strong bg-rule md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)]"
    >
      <div className="flex flex-col gap-3 bg-panel p-5">
        <Eyebrow>Batch</Eyebrow>
        <div className="flex flex-wrap gap-x-8 gap-y-3">
          <Stat label="Total files" value={summary.total_files} />
          <Stat label="Processed" value={summary.processed_files} hint="fresh this run" />
          <Stat label="Checkpoint hits" value={summary.checkpoint_hits} hint="reused" />
        </div>
      </div>
      <div className="flex flex-col gap-3 bg-panel p-5">
        <Eyebrow>Decisions</Eyebrow>
        <ul className="grid gap-2">
          {STATUSES.map((status) => (
            <li key={status} className="flex items-center justify-between gap-3">
              <StatusBadge status={status} />
              <span className="font-mono text-sm font-semibold tabular-nums">{formatInteger(summary.status_counts[status])}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-3 bg-panel p-5 md:col-span-2 xl:col-span-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Eyebrow>Cost ledger</Eyebrow>
          <div role="group" aria-label="Ledger scope" className="inline-flex rounded-md border border-rule-strong p-0.5">
            {LEDGER_MODES.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
                className={`rounded px-2.5 py-1 text-xs font-semibold ${mode === value ? 'bg-accent text-white' : 'text-ink-2 hover:bg-accent-soft'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
          {ledgerRows(ledger).map((row) => (
            <div key={row.key} className="flex items-baseline justify-between gap-3 border-b border-rule/70 py-1">
              <dt className="text-sm text-ink-2">{row.label}</dt>
              <dd className="font-mono text-sm tabular-nums">{row.value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-ink-3">
          {mode === 'current'
            ? 'Fresh attempts in this run only. '
            : 'All documents in the report, including checkpoint hits. '}
          Costs are estimates from user-supplied rates, not provider invoices.
        </p>
      </div>
    </section>
  );
}
