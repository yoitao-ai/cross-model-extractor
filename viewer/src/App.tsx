import { useState } from 'react';

import { DocumentDetail } from './components/DocumentDetail';
import { DocumentSidebar } from './components/DocumentSidebar';
import { HeaderBar } from './components/HeaderBar';
import { InjectedErrorsView } from './components/InjectedErrorsView';
import { MainTabs, type View } from './components/MainTabs';
import { SummaryStrip } from './components/SummaryStrip';
import { useReportLoader } from './hooks/useReportLoader';
import type { Report } from './types/report';

function ReportView({ report }: { report: Report }) {
  const [view, setView] = useState<View>('documents');
  const [docIndex, setDocIndex] = useState(0);
  const index = Math.min(docIndex, report.documents.length - 1);
  const doc = report.documents[index];

  return (
    <>
      <SummaryStrip summary={report.summary} />
      <MainTabs
        view={view}
        onChange={setView}
        counts={{ documents: report.documents.length, injections: report.injected_errors.length }}
      >
        {view === 'injections' ? (
          <InjectedErrorsView injections={report.injected_errors} />
        ) : doc ? (
          <div className="grid gap-6 lg:grid-cols-[minmax(14rem,18rem)_minmax(0,1fr)]">
            <DocumentSidebar documents={report.documents} selected={index} onSelect={setDocIndex} />
            <DocumentDetail key={index} doc={doc} />
          </div>
        ) : (
          <p className="text-sm text-ink-3">This report has no documents.</p>
        )}
      </MainTabs>
    </>
  );
}

function EmptyState() {
  return (
    <section aria-label="Load a report" className="grid place-items-center gap-2 rounded-lg border-2 border-dashed border-rule-strong bg-panel px-6 py-16 text-center">
      <h2 className="font-serif text-xl font-semibold">Drop a <span className="font-mono">report.json</span> here</h2>
      <p className="max-w-prose text-sm text-ink-2">
        Or use <strong>Load local report.json</strong>. The viewer opens
        {' '}<span className="font-mono">examples/output/report.json</span> automatically when it is served.
      </p>
    </section>
  );
}

export function App() {
  const { report, revision, label, error, loadFile } = useReportLoader();
  return (
    <>
      <HeaderBar label={label} onFile={loadFile} />
      {error ? (
        <div role="alert" className="mx-4 mt-4 rounded-lg border border-incomplete/40 bg-incomplete-bg px-4 py-3 text-incomplete sm:mx-8">
          <strong>{error.title}</strong>
          <pre className="mt-1 whitespace-pre-wrap font-mono text-sm [overflow-wrap:anywhere]">{error.message}</pre>
        </div>
      ) : null}
      <main className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 px-4 py-6 sm:px-8">
        {report ? <ReportView key={revision} report={report} /> : <EmptyState />}
      </main>
    </>
  );
}
