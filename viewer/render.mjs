// DOM builders. Report data only ever reaches the page through text nodes,
// textContent, or attribute setters; this module never assigns HTML strings.

import { STATUSES } from './report-schema.mjs';
import {
  ROLE_LABELS,
  attemptTimeline,
  columnNumber,
  documentSummary,
  formatCell,
  formatCost,
  formatInteger,
  formulaCitation,
  ledgerRows,
  outputExtras,
  reasonLabel,
  recheckState,
  resolveCitation,
  runIssues,
  sheetColumns,
  statusMeta,
  summarizeInjection,
} from './view-model.mjs';

/** Create an element. Strings and numbers among children become text nodes. */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/**
 * Arrow keys, Home and End move between the tabs of a tablist. Selection
 * follows focus; the re-render restores focus through data-focus-key.
 */
export function onTabKeydown(event) {
  const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]')];
  const current = tabs.indexOf(event.target);
  const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (current < 0 || next === undefined) return;
  event.preventDefault();
  const tab = tabs[(next + tabs.length) % tabs.length];
  tab.focus();
  tab.click();
}

const mono = (text, className = '') => h('span', { class: `mono ${className}`.trim() }, text);

export function statusBadge(status) {
  const meta = statusMeta(status);
  return h('span', { class: `badge badge--${meta.tone}`, title: String(status) },
    h('span', { class: 'badge__glyph', 'aria-hidden': 'true' }, meta.glyph), meta.label);
}

function pill(ok, yes = 'Passed', no = 'Failed') {
  return h('span', { class: `pill ${ok ? 'pill--ok' : 'pill--bad'}` }, ok ? `✓ ${yes}` : `× ${no}`);
}

const roleChip = (role) => h('span', { class: `role role--${role}`, title: ROLE_LABELS[role] }, role);

// ---------------------------------------------------------------- overview

export function renderOverview(report, ledgerMode, actions) {
  const summary = report.summary;
  const ledger = ledgerMode === 'current' ? summary.current_run_ledger : summary.ledger;
  const stat = (label, value, hint) => h('div', { class: 'stat' },
    h('span', { class: 'stat__label' }, label),
    h('span', { class: 'stat__value num' }, formatInteger(value)),
    hint ? h('span', { class: 'stat__hint' }, hint) : null);

  const toggle = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Ledger scope' },
    [['all', 'All documents'], ['current', 'This run only']].map(([mode, label]) =>
      h('button', {
        type: 'button',
        class: 'segmented__option',
        'aria-pressed': String(ledgerMode === mode),
        dataset: { focusKey: `ledger:${mode}` },
        onclick: () => actions.setLedgerMode(mode),
      }, label)));

  return h('section', { class: 'overview', 'aria-label': 'Batch summary' },
    h('div', { class: 'overview__block' },
      h('h2', { class: 'eyebrow' }, 'Batch'),
      h('div', { class: 'stats' },
        stat('Total files', summary.total_files),
        stat('Processed', summary.processed_files, 'fresh this run'),
        stat('Checkpoint hits', summary.checkpoint_hits, 'reused'))),
    h('div', { class: 'overview__block' },
      h('h2', { class: 'eyebrow' }, 'Decisions'),
      h('ul', { class: 'status-counts' }, STATUSES.map((status) =>
        h('li', { class: 'status-count' },
          statusBadge(status),
          h('span', { class: 'status-count__value num' }, formatInteger(summary.status_counts[status])))))),
    h('div', { class: 'overview__block overview__block--ledger' },
      h('div', { class: 'overview__head' }, h('h2', { class: 'eyebrow' }, 'Cost ledger'), toggle),
      h('dl', { class: 'ledger' }, ledgerRows(ledger).map((row) =>
        h('div', { class: 'ledger__row' }, h('dt', {}, row.label), h('dd', { class: 'num' }, row.value)))),
      h('p', { class: 'fineprint' }, ledgerMode === 'current'
        ? 'Fresh attempts in this run only. '
        : 'All documents in the report, including checkpoint hits. ',
      'Costs are estimates from user-supplied rates, not provider invoices.')));
}

// ---------------------------------------------------------------- issues and citations

/**
 * An issue or formula with its location. When it cites anything, a Locate
 * button highlights the cited rows and cells in the source grid. The button
 * holds only its label, so a formula's table keeps its table semantics.
 */
function citationItem({ doc, key, citation, ctx, title, label, detail = null, tone }) {
  const resolved = resolveCitation(doc, citation);
  const hasLocation = (citation.rows?.length ?? 0) + (citation.cells?.length ?? 0) > 0
    || (citation.sheet !== null && citation.sheet !== undefined);
  const where = h('span', { class: 'cite__where' },
    resolved.documentLevel
      ? h('span', { class: 'loc loc--doc' }, 'Document-level')
      : h('span', { class: `loc ${resolved.sheetFound ? '' : 'loc--missing'}` }, citation.sheet),
    (citation.rows ?? []).map((row) => h('span', {
      class: `loc mono ${resolved.rows.includes(row) ? '' : 'loc--missing'}`,
    }, `row ${row}`)),
    (citation.cells ?? []).map((cell) => h('span', {
      class: `loc mono ${resolved.cells.includes(cell) ? '' : 'loc--missing'}`,
    }, cell)));
  const missing = resolved.missing.length
    ? h('span', { class: 'cite__missing' }, `Not in source: ${resolved.missing.map((m) => m.label).join(', ')}`)
    : null;
  const active = hasLocation && ctx.highlight?.key === key;
  const locate = hasLocation ? h('button', {
    type: 'button',
    class: 'cite__locate',
    'aria-pressed': String(active),
    'aria-label': `Locate ${label} in the source sheet`,
    dataset: { focusKey: `cite:${key}` },
    onclick: () => ctx.cite(key, citation, resolved),
  }, 'Locate') : null;
  return h('div', { class: `cite cite--${tone} ${active ? 'cite--active' : ''}`.trim() },
    h('div', { class: 'cite__head' }, title, locate),
    detail, where, missing);
}

function issueList(doc, issues, keyPrefix, ctx, tone, owner = '') {
  return h('ul', { class: 'issues' }, issues.map((issue, index) => h('li', {},
    citationItem({
      doc, key: `${keyPrefix}:${index}`, citation: issue, ctx, tone, label: `${owner}${issue.code}`,
      title: h('span', { class: 'cite__body' }, mono(issue.code, 'cite__code'), h('span', {}, issue.message)),
    }))));
}

function formulaItem(doc, formula, key, ctx, tone = 'formula', owner = 'accepted ') {
  const total = formula.components.reduce((sum, component) => sum + component.parts, 0);
  const title = h('span', { class: 'formula__head' },
    mono(formula.parent_code, 'formula__code'),
    h('span', { class: 'formula__at' }, 'at ', mono(formula.parent_cell)));
  const table = h('table', { class: 'formula__table' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Row'), h('th', {}, 'Component'), h('th', { class: 'r' }, 'Parts'))),
    h('tbody', {}, formula.components.map((component) => h('tr', {},
      h('td', { class: 'num' }, component.row),
      h('td', { class: 'mono' }, component.code),
      h('td', { class: 'num r' }, component.parts)))),
    h('tfoot', {}, h('tr', {}, h('td', { colspan: '2' }, 'Total'),
      h('td', { class: 'num r' }, Number(total.toPrecision(12))))));
  return citationItem({
    doc, key, citation: formulaCitation(formula), ctx, tone, title, detail: table,
    label: `${owner}formula ${formula.parent_code} at ${formula.parent_cell}`,
  });
}

// ---------------------------------------------------------------- model comparison

function confidenceMeter(value) {
  const clamped = Math.max(0, Math.min(100, Number(value) || 0));
  const bar = h('span', { class: 'meter__fill' });
  bar.style.width = `${clamped}%`;
  return h('span', { class: 'meter' },
    h('span', {
      class: 'meter__track', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100',
      'aria-valuenow': String(clamped), 'aria-label': 'Confidence',
    }, bar),
    h('span', { class: 'meter__value num' }, String(value)));
}

function attemptsView(run) {
  return h('ol', { class: 'attempts' }, attemptTimeline(run).map((attempt) => h('li', {
    class: `attempt attempt--${attempt.outcome}`,
  },
  h('span', { class: 'attempt__head' },
    h('span', { class: 'attempt__no num' }, `#${attempt.number}`),
    h('span', { class: 'attempt__outcome mono' }, attempt.outcome),
    attempt.retry ? h('span', { class: 'tag tag--retry' }, 'retry after transient error') : null),
  h('span', { class: 'attempt__usage num' },
    attempt.inputTokens === null
      ? 'usage unavailable'
      : `${formatInteger(attempt.inputTokens)} in · ${formatInteger(attempt.outputTokens)} out`,
    ` · ${formatCost(attempt.cost)}`),
  attempt.error ? h('span', { class: 'attempt__error mono' }, attempt.error) : null)));
}

function runCard(doc, run, ctx, recheck) {
  const issues = runIssues(run);
  const hard = issues.filter((item) => item.kind === 'hard').map((item) => item.issue);
  const missing = issues.filter((item) => item.kind === 'missing').map((item) => item.issue);
  const selected = doc.decision.selected_role === run.role;
  const extras = outputExtras(run);
  return h('article', { class: `run run--${run.role} ${selected ? 'run--selected' : ''}` },
    h('header', { class: 'run__head' },
      roleChip(run.role),
      h('div', { class: 'run__title' },
        h('h4', {}, ROLE_LABELS[run.role], run.role === 'C' ? ' · tie-breaker' : ''),
        mono(run.model, 'run__model')),
      selected ? h('span', { class: 'tag tag--selected' }, 'Selected') : null),
    run.role === 'C' && recheck ? h('p', { class: 'run__note' }, recheck.note,
      recheck.triggers.length ? ` Triggered by: ${recheck.triggers.map(reasonLabel).join('; ')}.` : '') : null,
    h('dl', { class: 'run__facts' },
      h('div', {}, h('dt', {}, 'Confidence'), h('dd', {},
        run.output ? confidenceMeter(run.output.confidence) : h('span', { class: 'muted' }, 'No output'))),
      h('div', {}, h('dt', {}, 'Source checks'), h('dd', {},
        run.checks ? pill(run.checks.passed) : h('span', { class: 'muted' }, 'Not checked'))),
      extras.model ? h('div', {}, h('dt', {}, 'Output model'), h('dd', {}, mono(extras.model, 'run__model'))) : null,
      extras.usage ? h('div', {}, h('dt', {}, 'Output usage'), h('dd', { class: 'num' },
        `${formatInteger(extras.usage.input_tokens)} in · ${formatInteger(extras.usage.output_tokens)} out`)) : null),
    h('section', { class: 'run__section' }, h('h5', {}, 'Attempts'), attemptsView(run)),
    h('section', { class: 'run__section' },
      h('h5', {}, 'Hard failures ', h('span', { class: 'count num' }, hard.length)),
      hard.length ? issueList(doc, hard, `run:${run.role}:hard`, ctx, 'hard', `${ROLE_LABELS[run.role]} `) : h('p', { class: 'muted' }, 'None')),
    h('section', { class: 'run__section' },
      h('h5', {}, 'Missing rows ', h('span', { class: 'count num' }, missing.length)),
      missing.length ? issueList(doc, missing, `run:${run.role}:missing`, ctx, 'missing', `${ROLE_LABELS[run.role]} `) : h('p', { class: 'muted' }, 'None')),
    h('section', { class: 'run__section' },
      h('h5', {}, 'Extracted formulas ', h('span', { class: 'count num' }, run.output ? run.output.formulas.length : 0)),
      run.output && run.output.formulas.length
        ? h('ul', { class: 'formulas' }, run.output.formulas.map((formula, index) =>
          h('li', {}, formulaItem(doc, formula, `run:${run.role}:formula:${index}`, ctx, 'extracted', `${ROLE_LABELS[run.role]} `))))
        : h('p', { class: 'muted' }, run.output ? 'None' : 'No usable output')));
}

function skippedCard(recheck) {
  return h('article', { class: `run run--C run--skipped ${recheck.skippedOnHardFailure ? 'run--hard-skip' : ''}` },
    h('header', { class: 'run__head' }, roleChip('C'),
      h('div', { class: 'run__title' }, h('h4', {}, 'Model C · tie-breaker'),
        h('span', { class: 'muted' }, 'Did not run'))),
    h('p', { class: 'run__note' }, recheck.note));
}

function comparison(doc, ctx) {
  if (!doc.runs.length) {
    return h('p', { class: 'empty-note' }, 'No model calls were made for this document.');
  }
  const recheck = recheckState(doc);
  const cards = doc.runs.map((run) => runCard(doc, run, ctx, run.role === 'C' ? recheck : null));
  if (!recheck.ran) cards.push(skippedCard(recheck));
  return h('div', { class: 'runs' }, cards);
}

// ---------------------------------------------------------------- source grid

function sourceGrid(doc, ctx) {
  if (!doc.sheets.length) return h('p', { class: 'empty-note' }, 'No source sheets are recorded.');
  const sheetIndex = Math.max(0, doc.sheets.findIndex((candidate) => candidate.name === ctx.sheetName));
  const sheet = doc.sheets[sheetIndex];
  const resolved = ctx.highlight?.resolved;
  const onSheet = resolved && resolved.sheet === sheet.name;
  const rowSet = new Set(onSheet ? resolved.rows : []);
  const cellSet = new Set(onSheet ? resolved.cells : []);
  const { columns, hidden } = sheetColumns(sheet);

  const tabs = h('div', { class: 'sheet-tabs', role: 'tablist', 'aria-label': 'Source sheets', onkeydown: onTabKeydown },
    doc.sheets.map((candidate, index) => h('button', {
      type: 'button',
      role: 'tab',
      class: 'sheet-tab',
      id: `sheet-tab-${index}`,
      'aria-selected': String(index === sheetIndex),
      'aria-controls': 'sheet-panel',
      tabindex: index === sheetIndex ? '0' : '-1',
      dataset: { focusKey: `sheet:${index}` },
      onclick: () => ctx.selectSheet(candidate.name),
    }, candidate.name, candidate.is_reference ? h('span', { class: 'tag tag--ref' }, 'Reference') : null)));

  // Only populated columns are drawn, under their original letters. A dashed
  // edge marks where empty columns were skipped.
  const skipsBefore = columns.map((column, index) =>
    index > 0 && columnNumber(column) > columnNumber(columns[index - 1]) + 1);
  const colClass = (index) => (skipsBefore[index] ? 'gap-left' : null);

  let previous = 0;
  const body = sheet.rows.map((row) => {
    const gap = previous && row.number > previous + 1;
    previous = row.number;
    const rowHit = rowSet.has(row.number);
    return h('tr', { class: `${rowHit ? 'hit-row' : ''} ${gap ? 'gap-before' : ''}`.trim() || null, dataset: { row: String(row.number) } },
      h('th', { scope: 'row', class: 'num' }, row.number),
      columns.map((column, index) => {
        const cell = formatCell(row.cells[column], column, row.percentage_columns);
        const hit = cellSet.has(`${column}${row.number}`);
        const numeric = typeof row.cells[column] === 'number';
        return h('td', {
          class: [hit ? 'hit-cell' : '', numeric ? 'num r' : '', colClass(index) ?? ''].join(' ').trim() || null,
          title: cell.raw === null ? null : `Raw value: ${cell.raw}`,
        }, cell.text);
      }));
  });

  const status = !resolved
    ? 'Select Locate on an issue or formula to highlight its source rows and cells.'
    : resolved.documentLevel && !resolved.rows.length && !resolved.cells.length
      ? 'Document-level citation: nothing to highlight in the grid.'
      : !resolved.sheetFound
        ? 'The cited sheet is not in this document, so nothing is highlighted.'
        : onSheet
          ? `Highlighting ${resolved.rows.length} row(s) and ${resolved.cells.length} cell(s) on this sheet.`
          : `The highlighted citation is on another sheet: ${resolved.sheet}.`;

  return h('div', { class: 'grid-panel' },
    tabs,
    h('div', { id: 'sheet-panel', class: 'grid-panel', role: 'tabpanel', 'aria-labelledby': `sheet-tab-${sheetIndex}` },
      sheet.is_reference ? h('p', { class: 'fineprint' }, 'Reference sheet: kept in the report and excluded from extraction.') : null,
      h('p', { class: 'grid-status', role: 'status' }, status),
      hidden ? h('p', { class: 'fineprint' },
        `Showing the first ${columns.length} populated columns; ${hidden} more are not drawn.`) : null,
      h('div', { class: 'grid-scroll', dataset: { keepScroll: 'grid' } },
        h('table', { class: 'grid' },
          h('thead', {}, h('tr', {}, h('th', { class: 'corner', 'aria-label': 'Row' }),
            columns.map((column, index) => h('th', { scope: 'col', class: colClass(index) }, column)))),
          h('tbody', {}, body)))));
}

// ---------------------------------------------------------------- document detail

export function renderDocument(doc, ctx) {
  const decision = doc.decision;
  return h('div', { class: 'detail' },
    h('header', { class: 'detail__head' },
      h('div', { class: 'detail__title' },
        h('h3', { class: 'filename mono' }, doc.file),
        statusBadge(decision.status),
        doc.checkpoint_hit ? h('span', { class: 'tag tag--checkpoint' }, 'Checkpoint hit') : null),
      h('dl', { class: 'facts' },
        h('div', {}, h('dt', {}, 'Selected role'), h('dd', {},
          decision.selected_role ? roleChip(decision.selected_role) : h('span', { class: 'muted' }, 'None'))),
        h('div', {}, h('dt', {}, 'Attempts'), h('dd', { class: 'num' }, formatInteger(doc.ledger.attempts))),
        h('div', {}, h('dt', {}, 'Tokens'), h('dd', { class: 'num' },
          `${formatInteger(doc.ledger.input_tokens)} in · ${formatInteger(doc.ledger.output_tokens)} out`)),
        h('div', {}, h('dt', {}, 'Est. cost'), h('dd', { class: 'num' }, formatCost(doc.ledger.estimated_cost_usd))),
        h('div', {}, h('dt', {}, 'Unpriced attempts'), h('dd', { class: 'num' }, formatInteger(doc.ledger.unpriced_attempts)))),
      h('ul', { class: 'reasons', 'aria-label': 'Decision reasons' }, decision.reasons.map((code) =>
        h('li', { class: 'reason', title: code }, reasonLabel(code), mono(code, 'reason__code'))))),
    doc.source_failures.length ? h('section', { class: 'block' },
      h('h4', { class: 'block__title' }, 'Source failures'),
      issueList(doc, doc.source_failures, 'source', ctx, 'hard', 'source failure ')) : null,
    h('section', { class: 'block' },
      h('h4', { class: 'block__title' }, 'Accepted formulas'),
      decision.formulas.length
        ? h('ul', { class: 'formulas formulas--accepted' }, decision.formulas.map((formula, index) =>
          h('li', {}, formulaItem(doc, formula, `accepted:${index}`, ctx))))
        : h('p', { class: 'muted' }, 'No formulas were accepted. Only pass statuses accept formulas.')),
    h('section', { class: 'block' },
      h('h4', { class: 'block__title' }, 'Model comparison'),
      comparison(doc, ctx)),
    h('section', { class: 'block', dataset: { region: 'grid' } },
      h('h4', { class: 'block__title' }, 'Source sheet'),
      sourceGrid(doc, ctx)));
}

// ---------------------------------------------------------------- lists

export function renderDocumentList(documents, selected, actions) {
  return h('ul', { class: 'doc-list', 'aria-label': 'Documents' }, documents.map((doc, index) => {
    const info = documentSummary(doc);
    return h('li', {}, h('button', {
      type: 'button',
      class: 'doc-item',
      'aria-current': index === selected ? 'true' : null,
      dataset: { focusKey: `doc:${index}` },
      onclick: () => actions.selectDocument(index),
    },
    h('span', { class: 'doc-item__file mono' }, info.file),
    h('span', { class: 'doc-item__meta' },
      statusBadge(info.status),
      h('span', { class: 'roles', 'aria-label': 'Model roles run' },
        info.roles.length ? info.roles.map(roleChip) : h('span', { class: 'muted' }, 'no model calls')),
      info.checkpointHit ? h('span', { class: 'tag tag--checkpoint' }, 'Checkpoint') : null)));
  }));
}

export function renderInjections(injections, openId, actions, detailFor) {
  if (!injections.length) {
    return h('p', { class: 'empty-note' }, 'This report has no injected error tests. Regular runs leave the list empty.');
  }
  return h('ul', { class: 'injections' }, injections.map((injection) => {
    const info = summarizeInjection(injection);
    const open = openId === injection.id;
    return h('li', { class: `injection ${open ? 'injection--open' : ''}` },
      h('div', { class: 'injection__row' },
        h('div', { class: 'injection__id' },
          mono(info.id, 'injection__name'),
          h('p', {}, info.description)),
        h('dl', { class: 'injection__facts' },
          h('div', {}, h('dt', {}, 'Expected'), h('dd', {}, statusBadge(info.expectedStatus))),
          h('div', {}, h('dt', {}, 'Actual'), h('dd', {}, statusBadge(info.actualStatus))),
          h('div', {}, h('dt', {}, 'Expected issue'), h('dd', {}, mono(info.expectedIssue),
            info.issueObserved ? null : h('span', { class: 'muted' }, ' (not observed)'))),
          h('div', {}, h('dt', {}, 'Model C'), h('dd', {}, info.modelCRan ? 'Ran' : 'Did not run')),
          h('div', {}, h('dt', {}, 'Check'), h('dd', {}, pill(info.passed)))),
        h('button', {
          type: 'button',
          class: 'button button--ghost',
          'aria-expanded': String(open),
          dataset: { focusKey: `injection:${info.id}` },
          onclick: () => actions.toggleInjection(injection.id),
        }, open ? 'Hide report' : 'Inspect report')),
      open ? h('div', { class: 'injection__detail' }, detailFor(injection.report)) : null);
  }));
}
