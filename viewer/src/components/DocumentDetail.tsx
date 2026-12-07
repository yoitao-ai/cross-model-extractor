import { useEffect, useRef, useState } from 'react';

import type { DocumentReport } from '../types/report';
import { DecisionBanner } from './DecisionBanner';
import { ModelComparison } from './ModelComparison';
import { SourceSheetGrid } from './SourceSheetGrid';
import { SectionTitle } from './ui/Badges';
import { CitationContext, IssueList, type Highlight } from './ui/Citation';

/**
 * One document report. It owns the selected sheet and highlighted citation;
 * mount it with a key per document so that state resets when the document does.
 */
export function DocumentDetail({ doc }: { doc: DocumentReport }) {
  const [sheetName, setSheetName] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const cite: (key: string, resolved: Highlight['resolved']) => void = (key, resolved) => {
    if (highlight?.key === key) {
      setHighlight(null);
      return;
    }
    setHighlight({ key, resolved });
    if (resolved.sheetFound && resolved.sheet !== null) setSheetName(resolved.sheet);
  };

  // Reveal a new highlight: the cell first, so a wide sheet also scrolls sideways to it.
  useEffect(() => {
    if (!highlight) return;
    const node = root.current;
    const target = node?.querySelector('.hit-cell') ?? node?.querySelector('.hit-row')
      ?? node?.querySelector('[data-region="grid"]');
    target?.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  }, [highlight]);

  return (
    <CitationContext.Provider value={{ doc, highlight, cite }}>
      <div ref={root} className="flex min-w-0 flex-col gap-6">
        <DecisionBanner doc={doc} />
        {doc.source_failures.length > 0 ? (
          <section>
            <SectionTitle>Source failures</SectionTitle>
            <IssueList issues={doc.source_failures} keyPrefix="source" tone="hard" owner="source failure " />
          </section>
        ) : null}
        <ModelComparison doc={doc} />
        <SourceSheetGrid
          doc={doc}
          sheetName={sheetName}
          onSelectSheet={setSheetName}
          highlight={highlight?.resolved ?? null}
        />
      </div>
    </CitationContext.Provider>
  );
}
