import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import sampleText from '../../examples/output/report.json?raw';
import { App } from './App';
import type { Report } from './types/report';

const sample = (): Report => JSON.parse(sampleText) as Report;
const XSS = '<img src=x onerror=alert(1)>';

function serve(report: Report = sample()) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(report), { status: 200 })));
}

async function renderLoaded(report?: Report) {
  serve(report);
  const user = userEvent.setup();
  const view = render(<App />);
  await screen.findByRole('heading', { name: '01_standard.csv' });
  return { user, ...view };
}

const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('auto-loads the sample report and renders the summary and first document', async () => {
    await renderLoaded();
    expect(screen.getByTestId('source-label')).toHaveTextContent('examples/output/report.json');
    const summary = screen.getByRole('region', { name: 'Batch summary' });
    expect(within(summary).getByText('Unpriced attempts')).toBeInTheDocument();
    expect(within(summary).getByText(/not provider invoices/)).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Model A' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Model C' })).toHaveTextContent('Not needed');
  });

  it('toggles the ledger between all documents and this run', async () => {
    const report = sample();
    report.summary.current_run_ledger.attempts = 3;
    const { user } = await renderLoaded(report);
    const summary = screen.getByRole('region', { name: 'Batch summary' });
    const attempts = () => within(summary).getByText('Attempts').nextElementSibling;
    expect(attempts()).toHaveTextContent('7');
    await user.click(within(summary).getByRole('button', { name: 'This run only' }));
    expect(attempts()).toHaveTextContent('3');
    expect(within(summary).getByRole('button', { name: 'This run only' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('renders an HTML payload in a picked filename and report strings as literal text', async () => {
    const { user, container } = await renderLoaded();
    const report = sample();
    report.documents[0]!.file = XSS;
    report.documents[0]!.sheets[0]!.rows[0]!.cells.A = `<script>${XSS}</script>`;
    await user.upload(fileInput(), new File([JSON.stringify(report)], `${XSS}.json`, { type: 'application/json' }));

    await waitFor(() => expect(screen.getByTestId('source-label')).toHaveTextContent(`${XSS}.json`));
    expect(screen.getByRole('heading', { name: XSS })).toBeInTheDocument();
    expect(screen.getByText(`<script>${XSS}</script>`)).toBeInTheDocument();
    expect(container.querySelector('img, script')).toBeNull();
  });

  it('shows a path-specific error for an invalid file and keeps the current report', async () => {
    const { user } = await renderLoaded();
    const report = sample() as unknown as { documents: { runs: { output: { formulas: unknown } }[] }[] };
    report.documents[2]!.runs[0]!.output.formulas = null;
    await user.upload(fileInput(), new File([JSON.stringify(report)], 'broken.json'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load broken.json');
    expect(alert).toHaveTextContent('documents[2].runs[0].output.formulas must be an array.');
    expect(screen.getByTestId('source-label')).toHaveTextContent('examples/output/report.json');
    expect(screen.getByRole('heading', { name: '01_standard.csv' })).toBeInTheDocument();
  });

  it('rejects a pass with no accepted formulas and keeps the current report and selection', async () => {
    const { user } = await renderLoaded();
    const picked = screen.getByRole('button', { name: /03_two_formulas\.csv/ });
    await user.click(picked);
    expect(picked).toHaveAttribute('aria-current', 'true');

    const report = sample();
    report.documents[0]!.decision.formulas = [];
    await user.upload(fileInput(), new File([JSON.stringify(report)], 'empty-pass.json'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load empty-pass.json');
    expect(alert).toHaveTextContent('documents[0].decision.formulas must not be empty for AUTO_PASS.');
    expect(screen.getByTestId('source-label')).toHaveTextContent('examples/output/report.json');
    expect(screen.getByRole('heading', { name: '03_two_formulas.csv' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /03_two_formulas\.csv/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.queryByText(/No formulas were accepted/)).toBeNull();
  });

  it('moves between report sections with ArrowRight, ArrowLeft, Home and End', async () => {
    const { user } = await renderLoaded();
    const documents = screen.getByRole('tab', { name: /Documents/ });
    const injections = screen.getByRole('tab', { name: /Injected error tests/ });
    expect(documents).toHaveAttribute('aria-selected', 'true');
    expect(document.getElementById('view-panel')).toHaveAttribute('aria-labelledby', 'tab-documents');

    documents.focus();
    await user.keyboard('{ArrowRight}');
    expect(injections).toHaveFocus();
    expect(injections).toHaveAttribute('aria-selected', 'true');
    expect(injections).toHaveAttribute('tabindex', '0');
    expect(documents).toHaveAttribute('tabindex', '-1');

    await user.keyboard('{Home}');
    expect(documents).toHaveFocus();
    expect(documents).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(injections).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(documents).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(injections).toHaveFocus();
  });

  it('switches sheet tabs with the keyboard and marks the reference sheet', async () => {
    const report = sample();
    report.documents[0]!.sheets.push({
      name: 'Catalog', is_reference: true, rows: [{ number: 1, cells: { A: 'code' }, percentage_columns: [] }],
    });
    const { user } = await renderLoaded(report);
    const sheets = screen.getByRole('tablist', { name: 'Source sheets' });
    const first = within(sheets).getByRole('tab', { name: '01_standard' });
    first.focus();
    await user.keyboard('{End}');
    const catalog = within(sheets).getByRole('tab', { name: /Catalog/ });
    expect(catalog).toHaveFocus();
    expect(catalog).toHaveAttribute('aria-selected', 'true');
    expect(catalog).toHaveTextContent('Reference');
    expect(screen.getByText(/Reference sheet: kept in the report/)).toBeInTheDocument();
  });

  it('Locate highlights the exact parent cell and component rows, then clears on a second press', async () => {
    const { user, container } = await renderLoaded();
    const locate = screen.getByRole('button', { name: 'Locate accepted formula F-101 at B2 in the source sheet' });
    expect(locate.closest('table')).toBeNull();

    await user.click(locate);
    expect(locate).toHaveAttribute('aria-pressed', 'true');
    const hitCells = [...container.querySelectorAll('.hit-cell')].map((node) => node.getAttribute('data-cell'));
    expect(hitCells).toEqual(['B2']);
    const hitRows = [...container.querySelectorAll('.hit-row')].map((node) => node.getAttribute('data-row'));
    expect(hitRows).toEqual(['4', '5', '6']);
    expect(screen.getByText('Highlighting 3 row(s) and 1 cell(s) on this sheet.')).toBeInTheDocument();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts[0]).toBe(container.querySelector('.hit-cell'));

    await user.click(locate);
    expect(locate).toHaveAttribute('aria-pressed', 'false');
    expect(container.querySelector('.hit-cell, .hit-row')).toBeNull();
  });

  it('never highlights a blank cell and lists citations that are not in the source', async () => {
    const report = sample();
    // Row 7 has no B key, so B7 is blank; row 4 has a real 0 in C.
    report.documents[3]!.sheets[0]!.rows.push({ number: 7, cells: { A: 'Total', C: 0 }, percentage_columns: [] });
    report.documents[3]!.source_failures = [{
      code: 'CITED', message: 'Cites real, blank and absent places.', sheet: '04_conflicting_values', rows: [7, 99], cells: ['C7', 'B7', 'Z99'],
    }];
    const { user, container } = await renderLoaded(report);
    await user.click(screen.getByRole('button', { name: /04_conflicting_values\.csv/ }));
    await user.click(screen.getByRole('button', { name: 'Locate source failure CITED in the source sheet' }));

    expect([...container.querySelectorAll('.hit-cell')].map((node) => node.getAttribute('data-cell'))).toEqual(['C7']);
    expect([...container.querySelectorAll('.hit-row')].map((node) => node.getAttribute('data-row'))).toEqual(['7']);
    expect(container.querySelector('tr[data-row="99"]')).toBeNull();
    expect(screen.getByText('Not in source: Row 99, Cell B7, Cell Z99')).toBeInTheDocument();
  });

  it('formats percentage columns with the raw value in a tooltip', async () => {
    const report = sample();
    const row = report.documents[0]!.sheets[0]!.rows[3]!;
    row.cells.D = 0.55;
    row.percentage_columns = ['D'];
    const { container } = await renderLoaded(report);
    const cell = container.querySelector('[data-cell="D4"]');
    expect(cell).toHaveTextContent('55%');
    expect(cell).toHaveAttribute('title', 'Raw value: 0.55');
  });

  it('renders the injected error tests with expected and actual status and a nested report', async () => {
    const { user } = await renderLoaded();
    await user.click(screen.getByRole('tab', { name: /Injected error tests/ }));
    const items = screen.getAllByRole('listitem').filter((node) => node.querySelector('button[aria-expanded]'));
    expect(items).toHaveLength(3);
    for (const [index, id] of ['wrong_quantity', 'dropped_component_row', 'wrong_parent_code'].entries()) {
      expect(items[index]).toHaveTextContent(id);
      expect(items[index]).toHaveTextContent('✓ Passed');
    }
    expect(items[1]).toHaveTextContent('Ran');
    expect(items[0]).toHaveTextContent('Did not run');

    const inspect = within(items[1]!).getByRole('button', { name: 'Inspect report' });
    await user.click(inspect);
    expect(inspect).toHaveAttribute('aria-expanded', 'true');
    expect(within(items[1]!).getByRole('article', { name: 'Model C' })).toHaveTextContent('tie-breaker');
    await user.click(within(items[1]!).getByRole('button', { name: 'Hide report' }));
    expect(within(items[1]!).queryByRole('article')).toBeNull();
  });
});
