import type { ReactNode } from 'react';

import { formatCost, formatInteger, reasonLabel } from '../lib/viewModel';
import type { DocumentReport } from '../types/report';
import { Mono, Muted, RoleChip, SectionTitle, StatusBadge, Tag } from './ui/Badges';
import { FormulaItem } from './ui/Citation';

/** The document's decision: status, selected role, reasons, ledger and accepted formulas. */
export function DecisionBanner({ doc }: { doc: DocumentReport }) {
  const { decision, ledger } = doc;
  const facts: [string, ReactNode][] = [
    ['Selected role', decision.selected_role ? <RoleChip role={decision.selected_role} /> : <Muted>None</Muted>],
    ['Attempts', formatInteger(ledger.attempts)],
    ['Tokens', `${formatInteger(ledger.input_tokens)} in · ${formatInteger(ledger.output_tokens)} out`],
    ['Est. cost', formatCost(ledger.estimated_cost_usd)],
    ['Unpriced attempts', formatInteger(ledger.unpriced_attempts)],
  ];
  return (
    <>
      <header className="flex flex-col gap-4 rounded-lg border border-rule-strong bg-panel p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="min-w-0 font-mono text-lg font-semibold [overflow-wrap:anywhere]">{doc.file}</h3>
          <StatusBadge status={decision.status} />
          {doc.checkpoint_hit ? <Tag tone="accent">Checkpoint hit</Tag> : null}
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">{label}</dt>
              <dd className="mt-0.5 font-mono text-sm tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <ul aria-label="Decision reasons" className="flex flex-wrap gap-2">
          {decision.reasons.map((code, index) => (
            <li key={index} title={code} className="inline-flex flex-wrap items-baseline gap-2 rounded-md bg-paper px-2.5 py-1 text-sm ring-1 ring-rule">
              {reasonLabel(code)}
              <Mono className="text-xs text-ink-3">{code}</Mono>
            </li>
          ))}
        </ul>
      </header>
      <section>
        <SectionTitle>Accepted formulas</SectionTitle>
        {decision.formulas.length > 0 ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {decision.formulas.map((formula, index) => (
              <li key={index} className="min-w-0">
                <FormulaItem formula={formula} citationKey={`accepted:${index}`} owner="accepted " />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-3">No formulas were accepted. Only pass statuses accept formulas.</p>
        )}
      </section>
    </>
  );
}
