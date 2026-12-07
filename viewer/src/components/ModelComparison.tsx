import type { ReactNode } from 'react';

import {
  ROLE_LABELS,
  attemptTimeline,
  formatCost,
  formatUsage,
  outputExtras,
  reasonLabel,
  recheckState,
  type RecheckState,
} from '../lib/viewModel';
import type { DocumentReport, ModelRun } from '../types/report';
import { Mono, Muted, Pill, RoleChip, SectionTitle, Tag } from './ui/Badges';
import { FormulaItem, IssueList } from './ui/Citation';

function ConfidenceMeter({ value }: { value: number }) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <span className="flex items-center gap-2">
      <span
        role="meter"
        aria-label="Confidence"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        className="h-2 w-24 overflow-hidden rounded-full bg-rule"
      >
        <span className="block h-full rounded-full bg-accent" style={{ width: `${clamped}%` }} />
      </span>
      <span className="font-mono text-sm tabular-nums">{value}</span>
    </span>
  );
}

const OUTCOME_CLASSES = {
  ok: 'border-l-pass',
  transient_error: 'border-l-review',
  error: 'border-l-incomplete',
};

function AttemptTimeline({ run }: { run: ModelRun }) {
  return (
    <ol className="grid gap-1.5">
      {attemptTimeline(run).map((attempt) => (
        <li key={attempt.number} className={`flex flex-col gap-0.5 rounded border border-l-4 border-rule bg-paper px-2.5 py-1.5 text-sm ${OUTCOME_CLASSES[attempt.outcome]}`}>
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs tabular-nums text-ink-3">#{attempt.number}</span>
            <Mono className="font-semibold">{attempt.outcome}</Mono>
            {attempt.retry ? <Tag tone="warn">retry after transient error</Tag> : null}
          </span>
          <span className="font-mono text-xs tabular-nums text-ink-2">
            {attempt.usage ? formatUsage(attempt.usage) : 'usage unavailable'}
            {` · ${formatCost(attempt.cost)}`}
          </span>
          {attempt.error ? <Mono className="text-xs text-incomplete [overflow-wrap:anywhere]">{attempt.error}</Mono> : null}
        </li>
      ))}
    </ol>
  );
}

function RunSection({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-rule pt-3">
      <h5 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">
        {title}
        {count === undefined ? null : <span className="rounded-full bg-paper px-1.5 font-mono tabular-nums text-ink-2 ring-1 ring-rule">{count}</span>}
      </h5>
      {children}
    </section>
  );
}

const None = ({ text = 'None' }: { text?: string }) => <p className="text-sm text-ink-3">{text}</p>;

function RunCard({ doc, run, recheck }: { doc: DocumentReport; run: ModelRun; recheck: RecheckState | null }) {
  const hard = run.checks?.hard_failures ?? [];
  const missing = run.checks?.missing_rows ?? [];
  const formulas = run.output?.formulas ?? [];
  const selected = doc.decision.selected_role === run.role;
  const extras = outputExtras(run);
  const owner = `${ROLE_LABELS[run.role]} `;
  const facts: [string, ReactNode][] = [
    ['Confidence', run.output ? <ConfidenceMeter value={run.output.confidence} /> : <Muted>No output</Muted>],
    ['Source checks', run.checks ? <Pill ok={run.checks.passed} /> : <Muted>Not checked</Muted>],
  ];
  if (extras.model) facts.push(['Output model', <Mono className="[overflow-wrap:anywhere]">{extras.model}</Mono>]);
  if (extras.usage) facts.push(['Output usage', <span className="font-mono text-sm tabular-nums">{formatUsage(extras.usage)}</span>]);

  return (
    <article
      aria-label={ROLE_LABELS[run.role]}
      className={`flex min-w-0 flex-col gap-3 rounded-lg border bg-panel p-4 ${selected ? 'border-pass shadow-[0_0_0_1px_var(--color-pass)]' : 'border-rule-strong'} ${run.role === 'C' ? 'bg-recheck-bg/30' : ''}`}
    >
      <header className="flex items-start gap-3">
        <RoleChip role={run.role} />
        <div className="min-w-0 flex-1">
          <h4 className="font-semibold">{ROLE_LABELS[run.role]}{run.role === 'C' ? ' · tie-breaker' : ''}</h4>
          <Mono className="text-ink-2 [overflow-wrap:anywhere]">{run.model}</Mono>
        </div>
        {selected ? <Tag tone="accent">Selected</Tag> : null}
      </header>
      {run.role === 'C' && recheck ? (
        <p className="text-sm text-ink-2">
          {recheck.note}
          {recheck.ran && recheck.triggers.length > 0 ? ` Triggered by: ${recheck.triggers.map(reasonLabel).join('; ')}.` : ''}
        </p>
      ) : null}
      <dl className="grid gap-2">
        {facts.map(([label, value]) => (
          <div key={label} className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-sm text-ink-2">{label}</dt>
            <dd className="min-w-0">{value}</dd>
          </div>
        ))}
      </dl>
      <RunSection title="Attempts"><AttemptTimeline run={run} /></RunSection>
      <RunSection title="Hard failures" count={hard.length}>
        {hard.length > 0 ? <IssueList issues={hard} keyPrefix={`run:${run.role}:hard`} tone="hard" owner={owner} /> : <None />}
      </RunSection>
      <RunSection title="Missing rows" count={missing.length}>
        {missing.length > 0 ? <IssueList issues={missing} keyPrefix={`run:${run.role}:missing`} tone="missing" owner={owner} /> : <None />}
      </RunSection>
      <RunSection title="Extracted formulas" count={formulas.length}>
        {formulas.length > 0 ? (
          <ul className="grid gap-2">
            {formulas.map((formula, index) => (
              <li key={index}>
                <FormulaItem formula={formula} citationKey={`run:${run.role}:formula:${index}`} tone="extracted" owner={owner} />
              </li>
            ))}
          </ul>
        ) : <None text={run.output ? 'None' : 'No usable output'} />}
      </RunSection>
    </article>
  );
}

function SkippedCard({ note, hardSkip }: { note: string; hardSkip: boolean }) {
  return (
    <article
      aria-label="Model C"
      className={`flex min-w-0 flex-col gap-3 rounded-lg border border-dashed p-4 ${hardSkip ? 'border-review bg-review-bg/40' : 'border-rule-strong bg-paper'}`}
    >
      <header className="flex items-start gap-3">
        <RoleChip role="C" />
        <div>
          <h4 className="font-semibold">Model C · tie-breaker</h4>
          <span className="text-sm text-ink-3">Did not run</span>
        </div>
      </header>
      <p className="text-sm text-ink-2">{note}</p>
    </article>
  );
}

/** Model A and B side by side, plus the isolated Model C recheck or why it did not run. */
export function ModelComparison({ doc }: { doc: DocumentReport }) {
  if (doc.runs.length === 0) {
    return (
      <section>
        <SectionTitle>Model comparison</SectionTitle>
        <None text="No model calls were made for this document." />
      </section>
    );
  }
  const recheck = recheckState(doc);
  return (
    <section>
      <SectionTitle>Model comparison</SectionTitle>
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {doc.runs.map((run, index) => (
          <RunCard key={index} doc={doc} run={run} recheck={run.role === 'C' ? recheck : null} />
        ))}
        {recheck.ran ? null : <SkippedCard note={recheck.note} hardSkip={recheck.skippedOnHardFailure} />}
      </div>
    </section>
  );
}
