// Loads a report, keeps view state, and re-renders on change.

import { h, onTabKeydown, renderDocument, renderDocumentList, renderInjections, renderOverview } from './render.mjs';
import { ReportError, parseReport, validateReport } from './report-schema.mjs';
import { createLoader } from './view-model.mjs';

const SAMPLE_URL = '../examples/output/report.json';

const $ = (selector) => document.querySelector(selector);
const app = $('#app');
const errorPanel = $('#error');
const sourceLabel = $('#source-label');

const state = {
  report: null,
  view: 'documents',
  ledgerMode: 'all',
  docIndex: 0,
  openInjection: null,
  // Per-document grid state, keyed by the document object being shown.
  sheetName: null,
  highlight: null,
};

function showError(title, message) {
  errorPanel.replaceChildren(
    h('strong', {}, title),
    h('pre', { class: 'error__message' }, message),
  );
  errorPanel.hidden = false;
}

function clearError() {
  errorPanel.hidden = true;
  errorPanel.replaceChildren();
}

function resetDetail() {
  state.sheetName = null;
  state.highlight = null;
}

const actions = {
  setLedgerMode(mode) { state.ledgerMode = mode; render(); },
  setView(view) { state.view = view; resetDetail(); render(); },
  selectDocument(index) { state.docIndex = index; resetDetail(); render(); },
  toggleInjection(id) {
    state.openInjection = state.openInjection === id ? null : id;
    resetDetail();
    render();
  },
};

function detailContext() {
  return {
    sheetName: state.sheetName,
    highlight: state.highlight,
    selectSheet(name) { state.sheetName = name; render(); },
    cite(key, citation, resolved) {
      if (state.highlight?.key === key) {
        state.highlight = null;
      } else {
        state.highlight = { key, resolved };
        if (resolved.sheetFound) state.sheetName = resolved.sheet;
      }
      render({ revealHighlight: Boolean(state.highlight) });
    },
  };
}

function tabs(report) {
  const tab = (view, label) => h('button', {
    type: 'button',
    role: 'tab',
    class: 'view-tab',
    id: `tab-${view}`,
    'aria-selected': String(state.view === view),
    'aria-controls': 'view-panel',
    tabindex: state.view === view ? '0' : '-1',
    dataset: { focusKey: `view:${view}` },
    onclick: () => actions.setView(view),
  }, label, h('span', { class: 'count num' }, report[view === 'documents' ? 'documents' : 'injected_errors'].length));
  return h('div', { class: 'view-tabs', role: 'tablist', 'aria-label': 'Report sections', onkeydown: onTabKeydown },
    tab('documents', 'Documents'), tab('injections', 'Injected error tests'));
}

function documentsView(report) {
  if (!report.documents.length) return h('p', { class: 'empty-note' }, 'This report has no documents.');
  const index = Math.min(state.docIndex, report.documents.length - 1);
  return h('div', { class: 'split' },
    h('nav', { class: 'sidebar', dataset: { keepScroll: 'sidebar' } },
      renderDocumentList(report.documents, index, actions)),
    renderDocument(report.documents[index], detailContext()));
}

function render({ revealHighlight = false } = {}) {
  const report = state.report;
  if (!report) return;
  // Re-rendering replaces every node, so remember which control had focus and
  // put focus back on its replacement.
  const focusKey = app.contains(document.activeElement) ? document.activeElement.dataset.focusKey : undefined;
  const scroll = {};
  for (const node of app.querySelectorAll('[data-keep-scroll]')) {
    scroll[node.dataset.keepScroll] = [node.scrollTop, node.scrollLeft];
  }

  const panel = state.view === 'documents'
    ? documentsView(report)
    : renderInjections(report.injected_errors, state.openInjection, actions,
      (doc) => renderDocument(doc, detailContext()));

  app.replaceChildren(
    renderOverview(report, state.ledgerMode, actions),
    tabs(report),
    h('div', { id: 'view-panel', role: 'tabpanel', 'aria-labelledby': `tab-${state.view}` }, panel),
  );

  for (const node of app.querySelectorAll('[data-keep-scroll]')) {
    const saved = scroll[node.dataset.keepScroll];
    if (saved) [node.scrollTop, node.scrollLeft] = saved;
  }
  if (focusKey) {
    const target = Array.from(app.querySelectorAll('[data-focus-key]'))
      .find((node) => node.dataset.focusKey === focusKey);
    target?.focus({ preventScroll: true });
  }
  if (revealHighlight) {
    // The cell first, so a wide sheet also scrolls sideways to it.
    const target = app.querySelector('.hit-cell') ?? app.querySelector('.hit-row')
      ?? app.querySelector('[data-region="grid"]');
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }
}

function show(report, { label }) {
  state.report = report;
  state.view = 'documents';
  state.docIndex = 0;
  state.openInjection = null;
  resetDetail();
  sourceLabel.textContent = label;
  clearError();
  render();
}

function showLoadError(error, { title, hint = '' }) {
  if (!state.report) sourceLabel.textContent = 'No report loaded';
  showError(title, `${error instanceof ReportError ? error.message : String(error)}${hint}`);
}

// The sample fetch and every local file read share one sequence, so only the
// newest load can change the report, the header, or the error banner.
const startLoad = createLoader({ onReport: show, onError: showLoadError });

function loadFile(file) {
  startLoad(async () => parseReport(await file.text()),
    { label: file.name, title: `Could not load ${file.name}` });
}

function loadSample() {
  if (location.protocol === 'file:') {
    sourceLabel.textContent = 'No report loaded';
    return;
  }
  sourceLabel.textContent = 'Loading…';
  startLoad(async () => {
    const response = await fetch(SAMPLE_URL, { cache: 'no-store' });
    if (!response.ok) throw new ReportError(`GET ${SAMPLE_URL} returned HTTP ${response.status}.`);
    let data;
    try {
      data = await response.json();
    } catch (error) {
      throw new ReportError(`The sample report is not valid JSON: ${error.message}`);
    }
    return validateReport(data);
  }, {
    label: 'examples/output/report.json',
    title: 'Could not load the sample report',
    hint: '\nLoad a local report.json instead.',
  });
}

// ---------------------------------------------------------------- file picker and drag-and-drop

$('#file-input').addEventListener('change', (event) => {
  const [file] = event.target.files;
  if (file) loadFile(file);
  event.target.value = '';
});

const dropOverlay = $('#drop-overlay');
let dragDepth = 0;
const hasFiles = (event) => Array.from(event.dataTransfer?.types ?? []).includes('Files');

window.addEventListener('dragenter', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth += 1;
  dropOverlay.hidden = false;
});
window.addEventListener('dragover', (event) => {
  if (hasFiles(event)) event.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropOverlay.hidden = true;
});
window.addEventListener('drop', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  const [file] = event.dataTransfer.files;
  if (file) loadFile(file);
});

document.documentElement.classList.add('js-ready');
loadSample();
