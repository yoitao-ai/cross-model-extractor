import type { ReactNode } from 'react';

import { ROLE_LABELS, STATUS_META, type Tone } from '../../lib/viewModel';
import type { Role, Status } from '../../types/report';

const TONE_CLASSES: Record<Tone, string> = {
  pass: 'bg-pass-bg text-pass border-pass/25',
  recheck: 'bg-recheck-bg text-recheck border-recheck/25',
  review: 'bg-review-bg text-review border-review/25',
  incomplete: 'bg-incomplete-bg text-incomplete border-incomplete/25',
};

export function StatusBadge({ status }: { status: Status }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONE_CLASSES[meta.tone]}`}
      title={status}
    >
      <span aria-hidden="true">{meta.glyph}</span>
      {meta.label}
    </span>
  );
}

export function Pill({ ok, yes = 'Passed', no = 'Failed' }: { ok: boolean; yes?: string; no?: string }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${ok ? TONE_CLASSES.pass : TONE_CLASSES.incomplete}`}>
      {ok ? `✓ ${yes}` : `× ${no}`}
    </span>
  );
}

const ROLE_CLASSES: Record<Role, string> = {
  A: 'bg-accent text-white',
  B: 'bg-ink-2 text-white',
  C: 'bg-recheck-bg text-recheck ring-1 ring-recheck/40',
};

export function RoleChip({ role }: { role: Role }) {
  return (
    <span
      className={`inline-grid size-6 shrink-0 place-items-center rounded font-mono text-xs font-bold ${ROLE_CLASSES[role]}`}
      title={ROLE_LABELS[role]}
    >
      {role}
    </span>
  );
}

export function Tag({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'warn' }) {
  const classes = {
    neutral: 'bg-paper text-ink-2 ring-rule-strong',
    accent: 'bg-accent-soft text-accent ring-accent/30',
    warn: 'bg-review-bg text-review ring-review/30',
  }[tone];
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded px-1.5 py-px text-[11px] font-semibold ring-1 ${classes}`}>
      {children}
    </span>
  );
}

export function Mono({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`font-mono text-[0.92em] ${className}`}>{children}</span>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <span className="text-ink-3">{children}</span>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h4 className="mb-3 font-serif text-lg font-semibold text-ink">{children}</h4>;
}
