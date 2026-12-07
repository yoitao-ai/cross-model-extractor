import type { DocumentReport } from '../types/report';
import { Muted, RoleChip, StatusBadge, Tag } from './ui/Badges';

interface DocumentSidebarProps {
  documents: DocumentReport[];
  selected: number;
  onSelect: (index: number) => void;
}

export function DocumentSidebar({ documents, selected, onSelect }: DocumentSidebarProps) {
  return (
    <nav aria-label="Documents" className="min-w-0 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
        {documents.map((doc, index) => {
          const current = index === selected;
          return (
            <li key={index} className="min-w-0">
              <button
                type="button"
                aria-current={current ? 'true' : undefined}
                onClick={() => onSelect(index)}
                className={`flex w-full min-w-0 flex-col gap-2 rounded-md border p-3 text-left transition-colors ${current ? 'border-accent bg-accent-soft shadow-sm' : 'border-rule bg-panel hover:border-rule-strong'}`}
              >
                <span className="font-mono text-sm font-semibold [overflow-wrap:anywhere]">{doc.file}</span>
                <span className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={doc.decision.status} />
                  <span className="inline-flex gap-1" aria-label="Model roles run">
                    {doc.runs.length > 0
                      ? doc.runs.map((run, runIndex) => <RoleChip key={runIndex} role={run.role} />)
                      : <span className="text-xs"><Muted>no model calls</Muted></span>}
                  </span>
                  {doc.checkpoint_hit ? <Tag tone="accent">Checkpoint</Tag> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
