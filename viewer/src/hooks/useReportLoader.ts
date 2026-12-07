import { useCallback, useEffect, useRef, useState } from 'react';

import { ReportError, parseReport, validateReport } from '../lib/reportSchema';
import type { Report } from '../types/report';

/** Relative to the page, so a built viewer works from any sub-path. */
export const SAMPLE_URL = 'examples/output/report.json';
const SAMPLE_LABEL = 'examples/output/report.json';

export interface LoadContext {
  label: string;
  title: string;
  hint?: string;
}

export interface LoadError {
  title: string;
  message: string;
}

/**
 * Run report loads so that only the newest one can change the page. Every load
 * takes the next token and aborts the one before it; a load that finishes or
 * fails after a newer one started, or after `cancel`, is ignored. So a slow
 * sample fetch cannot replace a report the user picked, or report an error
 * over it, and nothing lands after the page unmounts.
 */
export function createLoader(handlers: {
  onReport: (report: Report, context: LoadContext) => void;
  onError: (error: unknown, context: LoadContext) => void;
}) {
  let loadToken = 0;
  let controller: AbortController | null = null;

  const cancel = () => {
    loadToken += 1;
    controller?.abort();
    controller = null;
  };

  async function startLoad(read: (signal: AbortSignal) => Promise<Report>, context: LoadContext): Promise<void> {
    cancel();
    const token = loadToken;
    controller = new AbortController();
    let report: Report;
    try {
      report = await read(controller.signal);
    } catch (error) {
      if (token === loadToken) handlers.onError(error, context);
      return;
    }
    if (token === loadToken) handlers.onReport(report, context);
  }

  return { startLoad, cancel };
}

async function fetchSample(signal: AbortSignal): Promise<Report> {
  const response = await fetch(SAMPLE_URL, { cache: 'no-store', signal });
  signal.throwIfAborted();
  if (!response.ok) throw new ReportError(`GET ${SAMPLE_URL} returned HTTP ${response.status}.`);
  let data: unknown;
  try {
    data = await response.json();
  } catch (error) {
    throw new ReportError(`The sample report is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  return validateReport(data);
}

export interface ReportState {
  report: Report | null;
  /** Bumped on every accepted report, so views can reset their local state. */
  revision: number;
  label: string;
  error: LoadError | null;
}

/**
 * The sample fetch on mount and every local file read share one load
 * sequence, so only the newest load can change the report, label or error.
 */
export function useReportLoader() {
  const [state, setState] = useState<ReportState>({ report: null, revision: 0, label: 'Not loaded', error: null });

  const loader = useRef<ReturnType<typeof createLoader> | null>(null);
  loader.current ??= createLoader({
    onReport: (report, context) => setState((previous) => ({
      report, revision: previous.revision + 1, label: context.label, error: null,
    })),
    onError: (error, context) => setState((previous) => ({
      ...previous,
      label: previous.report ? previous.label : 'No report loaded',
      error: {
        title: context.title,
        message: `${error instanceof ReportError ? error.message : String(error)}${context.hint ?? ''}`,
      },
    })),
  });
  const { startLoad, cancel } = loader.current;

  // File.text() cannot be aborted, so a superseded read is dropped before parsing.
  const loadFile = useCallback((file: File) => startLoad(
    async (signal) => {
      const text = await file.text();
      signal.throwIfAborted();
      return parseReport(text);
    },
    { label: file.name, title: `Could not load ${file.name}` },
  ), [startLoad]);

  const loadSample = useCallback(() => {
    setState((previous) => (previous.report ? previous : { ...previous, label: 'Loading…' }));
    return startLoad(fetchSample, {
      label: SAMPLE_LABEL,
      title: 'Could not load the sample report',
      hint: '\nLoad a local report.json instead.',
    });
  }, [startLoad]);

  // StrictMode mounts twice in dev: the first sample fetch is aborted here.
  useEffect(() => {
    void loadSample();
    return cancel;
  }, [loadSample, cancel]);

  return { ...state, loadFile, loadSample };
}
