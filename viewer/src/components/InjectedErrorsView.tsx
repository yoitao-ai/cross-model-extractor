import { useState, type ReactNode } from 'react';

import { summarizeInjection } from '../lib/viewModel';
import type { Injection } from '../types/report';
import { DocumentDetail } from './DocumentDetail';
import { Mono, Muted, Pill, StatusBadge } from './ui/Badges';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">{label}</dt>
      <dd className="mt-1 text-sm">{children}</dd>
    </div>
  );
}

/** The sample error injections: expected vs actual outcome, with the full nested report on demand. */
export function InjectedErrorsView({ injections }: { injections: Injection[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  if (injections.length === 0) {
    return <p className="text-sm text-ink-3">This report has no injected error tests. Regular runs leave the list empty.</p>;
  }
  return (
    <ul className="grid gap-4">
      {injections.map((injection, index) => {
        const info = summarizeInjection(injection);
        const open = openId === injection.id;
        const detailId = `injection-detail-${index}`;
        return (
          <li key={index} className={`min-w-0 rounded-lg border bg-panel ${open ? 'border-accent shadow-sm' : 'border-rule-strong'}`}>
            <div className="flex flex-col gap-4 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <Mono className="text-base font-semibold [overflow-wrap:anywhere]">{info.id}</Mono>
                  <p className="mt-1 text-sm text-ink-2 [overflow-wrap:anywhere]">{info.description}</p>
                </div>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={open ? detailId : undefined}
                  onClick={() => setOpenId(open ? null : injection.id)}
                  className="shrink-0 rounded-md border border-rule-strong px-3 py-1.5 text-sm font-semibold text-accent hover:bg-accent-soft"
                >
                  {open ? 'Hide report' : 'Inspect report'}
                </button>
              </div>
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                <Fact label="Expected"><StatusBadge status={info.expectedStatus} /></Fact>
                <Fact label="Actual"><StatusBadge status={info.actualStatus} /></Fact>
                <Fact label="Expected issue">
                  <Mono className="[overflow-wrap:anywhere]">{info.expectedIssue}</Mono>
                  {info.issueObserved ? null : <Muted> (not observed)</Muted>}
                </Fact>
                <Fact label="Model C">{info.modelCRan ? 'Ran' : 'Did not run'}</Fact>
                <Fact label="Check"><Pill ok={info.passed} /></Fact>
              </dl>
            </div>
            {open ? (
              <div id={detailId} className="border-t border-rule bg-paper p-4 sm:p-5">
                <DocumentDetail key={injection.id} doc={injection.report} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
