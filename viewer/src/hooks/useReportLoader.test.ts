import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import sampleText from '../../../examples/output/report.json?raw';
import type { Report } from '../types/report';
import { createLoader, useReportLoader, type LoadContext } from './useReportLoader';

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const fakeReport = (name: string) => ({ name }) as unknown as Report;
const sampleWithFile = (file: string) => {
  const report = JSON.parse(sampleText) as Report;
  report.documents[0]!.file = file;
  return report;
};

// Lets the fetch, JSON parse and validation of a resolved response run to the end.
const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createLoader', () => {
  it('lets only the newest load change the page, whatever order loads finish in', async () => {
    const seen: unknown[] = [];
    const { startLoad } = createLoader({
      onReport: (report, context: LoadContext) => seen.push(['report', report, context.label]),
      onError: (error, context: LoadContext) => seen.push(['error', (error as Error).message, context.label]),
    });
    const ctx = (label: string) => ({ label, title: label });

    // A slow sample fetch, then a local file that finishes first.
    const sampleLoad = deferred<Report>();
    const first = startLoad(() => sampleLoad.promise, ctx('sample'));
    await startLoad(async () => fakeReport('fresh'), ctx('fresh.json'));
    sampleLoad.resolve(fakeReport('sample'));
    await first;
    expect(seen).toEqual([['report', fakeReport('fresh'), 'fresh.json']]);

    // A late failure of an older load does not show an error over a newer report.
    seen.length = 0;
    const failing = deferred<Report>();
    const third = startLoad(() => failing.promise, ctx('sample'));
    await startLoad(async () => fakeReport('newer'), ctx('newer.json'));
    failing.reject(new Error('HTTP 404'));
    await third;
    expect(seen).toEqual([['report', fakeReport('newer'), 'newer.json']]);

    // Two file reads finishing out of order: the later pick wins, and its error is shown.
    seen.length = 0;
    const older = deferred<Report>();
    const newer = deferred<Report>();
    const a = startLoad(() => older.promise, ctx('a.json'));
    const b = startLoad(() => newer.promise, ctx('b.json'));
    newer.reject(new Error('bad b'));
    await b;
    older.resolve(fakeReport('a'));
    await a;
    expect(seen).toEqual([['error', 'bad b', 'b.json']]);
  });

  it('aborts the load a newer one supersedes, and drops everything after cancel', async () => {
    const seen: string[] = [];
    const { startLoad, cancel } = createLoader({
      onReport: (_report, context) => seen.push(`report ${context.label}`),
      onError: (_error, context) => seen.push(`error ${context.label}`),
    });
    const signals: AbortSignal[] = [];
    const pending = deferred<Report>();
    const read = (signal: AbortSignal) => { signals.push(signal); return pending.promise; };

    const first = startLoad(read, { label: 'first', title: 'first' });
    const second = startLoad(read, { label: 'second', title: 'second' });
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);

    cancel();
    expect(signals[1]?.aborted).toBe(true);
    pending.resolve(fakeReport('late'));
    await Promise.all([first, second]);
    expect(seen).toEqual([]);
  });
});

describe('useReportLoader', () => {
  it('keeps a newer local file when the initial sample fetch resolves late', async () => {
    const response = deferred<Response>();
    const fetchMock = vi.fn(() => response.promise);
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useReportLoader());
    expect(fetchMock).toHaveBeenCalledWith('examples/output/report.json', expect.objectContaining({ cache: 'no-store' }));
    expect(result.current.label).toBe('Loading…');

    const file = new File([JSON.stringify(sampleWithFile('picked.xlsx'))], 'picked.json', { type: 'application/json' });
    await act(() => result.current.loadFile(file));
    expect(result.current.label).toBe('picked.json');

    await act(async () => {
      response.resolve(new Response(JSON.stringify(sampleWithFile('stale.xlsx')), { status: 200 }));
      await settle();
    });
    expect(result.current.label).toBe('picked.json');
    expect(result.current.report?.documents[0]?.file).toBe('picked.xlsx');
    expect(result.current.error).toBeNull();
  });

  it('does not let a late sample error cover a newer report', async () => {
    const response = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));
    const { result } = renderHook(() => useReportLoader());
    await act(() => result.current.loadFile(new File([sampleText], 'mine.json')));
    await act(async () => {
      response.resolve(new Response('nope', { status: 404 }));
      await settle();
    });
    expect(result.current.error).toBeNull();
    expect(result.current.label).toBe('mine.json');
  });

  it('shows a readable error and keeps the current report when a newer file is invalid', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(sampleText, { status: 200 })));
    const { result } = renderHook(() => useReportLoader());
    await waitFor(() => expect(result.current.report).not.toBeNull());
    const before = result.current.report;

    await act(() => result.current.loadFile(new File(['{"schema_version": 2}'], 'future.json')));
    expect(result.current.report).toBe(before);
    expect(result.current.label).toBe('examples/output/report.json');
    expect(result.current.error).toEqual({
      title: 'Could not load future.json',
      message: 'Unsupported schema_version 2. This viewer reads schema_version 1.',
    });
  });

  it('aborts the sample fetch on unmount and never parses a late response', async () => {
    const response = deferred<Response>();
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => response.promise);
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useReportLoader());
    const signal = fetchMock.mock.calls[0]?.[1].signal;
    expect(signal?.aborted).toBe(false);

    unmount();
    expect(signal?.aborted).toBe(true);
    const late = new Response(sampleText, { status: 200 });
    const json = vi.spyOn(late, 'json');
    await act(async () => {
      response.resolve(late);
      await settle();
    });
    expect(json).not.toHaveBeenCalled();
    expect(result.current.report).toBeNull();
  });

  it('drops a local file read that finishes after unmount', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    const text = deferred<string>();
    const file = new File([sampleText], 'slow.json');
    vi.spyOn(file, 'text').mockReturnValue(text.promise);
    const { result, unmount } = renderHook(() => useReportLoader());
    const load = result.current.loadFile(file);
    unmount();
    const parse = vi.spyOn(JSON, 'parse');
    text.resolve(sampleText);
    await load;
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
    expect(result.current.report).toBeNull();
    expect(result.current.label).toBe('Loading…');
  });

  it('aborts the first StrictMode sample fetch and loads from the second', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(sampleText, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useReportLoader(), { reactStrictMode: true });
    await waitFor(() => expect(result.current.report).not.toBeNull());
    const signals = fetchMock.mock.calls.map((call) => call[1].signal?.aborted);
    expect(signals).toEqual([true, false]);
    expect(result.current.revision).toBe(1);
    expect(result.current.error).toBeNull();
  });

  it('reports an HTTP failure of the sample with a hint', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('missing', { status: 404 })));
    const { result } = renderHook(() => useReportLoader());
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.label).toBe('No report loaded');
    expect(result.current.error?.message).toBe('GET examples/output/report.json returned HTTP 404.\nLoad a local report.json instead.');
  });
});
