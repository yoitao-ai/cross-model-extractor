import type { ReactNode } from 'react';

import { onTabKeydown } from './ui/tabKeys';

export type View = 'documents' | 'injections';

interface MainTabsProps {
  view: View;
  counts: Record<View, number>;
  onChange: (view: View) => void;
  children: ReactNode;
}

const TABS: [View, string][] = [['documents', 'Documents'], ['injections', 'Injected error tests']];

/** The two report sections as an ARIA tablist with arrow, Home and End keys. */
export function MainTabs({ view, counts, onChange, children }: MainTabsProps) {
  return (
    <div className="min-w-0">
      <div
        role="tablist"
        aria-label="Report sections"
        onKeyDown={onTabKeydown}
        className="flex flex-wrap gap-x-1 border-b border-rule-strong"
      >
        {TABS.map(([value, label]) => {
          const selected = view === value;
          return (
            <button
              key={value}
              type="button"
              role="tab"
              id={`tab-${value}`}
              aria-selected={selected}
              aria-controls="view-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(value)}
              className={`-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold ${selected ? 'border-accent text-accent' : 'border-transparent text-ink-2 hover:text-ink'}`}
            >
              {label}
              <span className="rounded-full bg-accent-soft px-2 font-mono text-xs tabular-nums text-accent">{counts[value]}</span>
            </button>
          );
        })}
      </div>
      <div id="view-panel" role="tabpanel" aria-labelledby={`tab-${view}`} className="min-w-0 pt-5">
        {children}
      </div>
    </div>
  );
}
