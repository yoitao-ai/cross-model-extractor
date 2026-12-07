import type { ChangeEvent } from 'react';

import { useFileDrop } from '../hooks/useFileDrop';

interface HeaderBarProps {
  label: string;
  onFile: (file: File) => void;
}

/** Brand, the current report source, and the two ways to load a local report. */
export function HeaderBar({ label, onFile }: HeaderBarProps) {
  const dragging = useFileDrop(onFile);

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onFile(file);
    event.target.value = '';
  };

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-rule-strong bg-panel px-4 py-4 sm:px-8">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">Cross-model extractor</p>
          <h1 className="font-serif text-2xl font-semibold tracking-tight">Audit Report Viewer</h1>
        </div>
        <div className="ml-auto flex min-w-0 flex-col items-end">
          <span className="text-[11px] uppercase tracking-[0.08em] text-ink-3">Report</span>
          <span className="max-w-[32ch] truncate font-mono text-sm" title={label} data-testid="source-label">{label}</span>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-accent bg-accent px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent/90 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent">
          Load local <span className="font-mono text-[0.92em]">report.json</span>
          <input className="sr-only" type="file" accept=".json,application/json" onChange={onChange} />
        </label>
      </header>
      {dragging ? (
        <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-accent/15 p-4 backdrop-blur-[1px]">
          <p className="rounded-lg border-2 border-dashed border-accent bg-panel px-8 py-6 text-lg font-semibold text-accent">
            Release to load <span className="font-mono">report.json</span>
          </p>
        </div>
      ) : null}
    </>
  );
}
