// Pure, DOM-free helpers that turn a validated schema version 1 report into
// view data. Every string taken from a report is returned unchanged; escaping is
// the renderer's job, and the renderer only uses DOM text APIs.

export const STATUS_META = {
  AUTO_PASS: { label: 'Passed', tone: 'pass', glyph: '✓' },
  AUTO_PASS_AFTER_RECHECK: { label: 'Passed after recheck', tone: 'recheck', glyph: '↻' },
  NEEDS_REVIEW: { label: 'Needs review', tone: 'review', glyph: '!' },
  MODEL_INCOMPLETE: { label: 'Model incomplete', tone: 'incomplete', glyph: '×' },
};

export const REASON_LABELS = {
  SOURCE_HARD_FAILURE: 'Source failed a hard check',
  SOURCE_READ_ERROR: 'Source could not be read',
  MODEL_HARD_FAILURE: 'Extraction failed a hard check',
  INITIAL_MODEL_FAILED: 'Initial model returned no usable answer',
  INITIAL_CONSENSUS: 'Models A and B agree',
  MODEL_DISAGREEMENT: 'Models A and B disagree',
  LOW_CONFIDENCE: 'Confidence below threshold',
  MISSING_SOURCE_ROWS: 'Extraction omitted source rows',
  RECHECK_MODEL_FAILED: 'Recheck model returned no usable answer',
  RECHECK_HARD_FAILURE: 'Recheck failed a hard check',
  RECHECK_CONSENSUS: 'Recheck confirmed a verified result',
  RECHECK_NO_CONSENSUS: 'Recheck did not confirm a verified result',
};

export const ROLE_LABELS = { A: 'Model A', B: 'Model B', C: 'Model C' };

// ---------------------------------------------------------------- loading

/**
 * Run report loads so that only the newest one can change the page. An older
 * load that finishes or fails after a newer one started is ignored, so a slow
 * sample fetch cannot replace a report the user picked, or report an error
 * over it. `read` returns a validated report; `context` is passed through.
 */
export function createLoader({ onReport, onError }) {
  let latest = 0;
  return async function startLoad(read, context) {
    const token = ++latest;
    let report;
    try {
      report = await read();
    } catch (error) {
      if (token === latest) onError(error, context);
      return;
    }
    if (token === latest) onReport(report, context);
  };
}

// ---------------------------------------------------------------- formatting

const isInteger = (value) => Number.isInteger(value);
const integerFormat = new Intl.NumberFormat('en-US');
const costFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 4,
  maximumFractionDigits: 6,
});

export const formatInteger = (value) => (isInteger(value) ? integerFormat.format(value) : '—');
export const formatCost = (value) => (typeof value === 'number' ? costFormat.format(value) : '—');

/** Format a fraction such as 0.7 as "70%" without floating-point noise. */
export function formatPercent(fraction) {
  return `${Number((fraction * 100).toPrecision(12))}%`;
}

/**
 * Display text for a cell. Numbers in a percentage column are fractions and
 * show as percentages, with the raw value kept for a tooltip.
 */
export function formatCell(value, column, percentageColumns = []) {
  if (value === null || value === undefined) return { text: '', raw: null };
  if (typeof value === 'number' && percentageColumns.includes(column)) {
    return { text: formatPercent(value), raw: String(value) };
  }
  if (typeof value === 'boolean') return { text: value ? 'TRUE' : 'FALSE', raw: null };
  return { text: String(value), raw: null };
}

export function ledgerRows(ledger) {
  return [
    { key: 'attempts', label: 'Attempts', value: formatInteger(ledger.attempts) },
    { key: 'input_tokens', label: 'Input tokens', value: formatInteger(ledger.input_tokens) },
    { key: 'output_tokens', label: 'Output tokens', value: formatInteger(ledger.output_tokens) },
    { key: 'estimated_cost_usd', label: 'Estimated cost', value: formatCost(ledger.estimated_cost_usd) },
    { key: 'unpriced_attempts', label: 'Unpriced attempts', value: formatInteger(ledger.unpriced_attempts) },
  ];
}

// ---------------------------------------------------------------- spreadsheet grid

/** "A" -> 1, "AA" -> 27. */
export function columnNumber(letters) {
  let number = 0;
  for (const char of letters) number = number * 26 + (char.charCodeAt(0) - 64);
  return number;
}

/** Parse an unqualified A1 address such as "C4". Returns null for anything else. */
export function parseA1(address) {
  const match = /^([A-Z]{1,3})([1-9]\d*)$/.exec(String(address));
  return match ? { column: match[1], row: Number(match[2]) } : null;
}

/** Grid columns are capped so one far-off cell cannot build a giant table. */
export const MAX_GRID_COLUMNS = 200;

/**
 * Populated column letters of a sheet in column order, such as A, B, AA, XFD.
 * Empty columns in between are skipped, so the cost is O(populated columns).
 * Returns at most `limit` columns and the number left out.
 */
export function sheetColumns(sheet, limit = MAX_GRID_COLUMNS) {
  const letters = new Set();
  for (const row of sheet.rows) {
    for (const key of Object.keys(row.cells)) {
      if (/^[A-Z]{1,3}$/.test(key)) letters.add(key);
    }
  }
  const all = [...letters].sort((a, b) => columnNumber(a) - columnNumber(b));
  return { columns: all.slice(0, limit), hidden: Math.max(0, all.length - limit) };
}

// ---------------------------------------------------------------- citations and highlights

/** A citation for an accepted or extracted formula: its parent cell and component rows. */
export function formulaCitation(formula) {
  return {
    sheet: formula.sheet,
    rows: formula.components.map((component) => component.row),
    cells: [formula.parent_cell],
  };
}

/**
 * Resolve an issue or formula citation against the document's source sheets.
 * Only locations that exist are returned for highlighting; anything else is
 * reported as missing so the UI can show it without inventing source rows.
 */
export function resolveCitation(doc, citation) {
  const rows = citation.rows ?? [];
  const cells = citation.cells ?? [];
  const sheet = citation.sheet === null || citation.sheet === undefined
    ? null
    : doc.sheets.find((candidate) => candidate.name === citation.sheet) ?? null;
  const result = {
    sheet: sheet ? sheet.name : null,
    documentLevel: citation.sheet === null || citation.sheet === undefined,
    sheetFound: Boolean(sheet),
    rows: [],
    cells: [],
    missing: [],
  };
  if (!result.documentLevel && !sheet) {
    result.missing.push({ kind: 'sheet', label: `Sheet "${citation.sheet}"` });
  }
  // A cell exists only when its own row holds that column key. A blank cell is
  // absent from the row, while 0, false and "" are real values.
  const rowsByNumber = new Map(sheet ? sheet.rows.map((row) => [row.number, row]) : []);
  for (const number of rows) {
    if (rowsByNumber.has(number)) result.rows.push(number);
    else result.missing.push({ kind: 'row', label: `Row ${number}` });
  }
  for (const address of cells) {
    const parsed = parseA1(address);
    const row = parsed ? rowsByNumber.get(parsed.row) : undefined;
    if (row && Object.hasOwn(row.cells, parsed.column)) {
      result.cells.push(address);
    } else {
      result.missing.push({ kind: 'cell', label: `Cell ${address}` });
    }
  }
  return result;
}

// ---------------------------------------------------------------- documents and runs

export function statusMeta(status) {
  return STATUS_META[status] ?? { label: String(status), tone: 'unknown', glyph: '?' };
}

export const reasonLabel = (code) => REASON_LABELS[code] ?? code;

export function documentSummary(doc) {
  return {
    file: doc.file,
    status: doc.decision.status,
    checkpointHit: doc.checkpoint_hit,
    roles: doc.runs.map((run) => run.role),
    sourceFailed: doc.source_failures.length > 0,
  };
}

/** Attempts in order, with each retry that follows a transient error flagged. */
export function attemptTimeline(run) {
  return run.attempts.map((attempt, index) => ({
    number: index + 1,
    outcome: attempt.outcome,
    error: attempt.error,
    retry: index > 0 && run.attempts[index - 1].outcome === 'transient_error',
    inputTokens: attempt.usage ? attempt.usage.input_tokens : null,
    outputTokens: attempt.usage ? attempt.usage.output_tokens : null,
    cost: attempt.estimated_cost_usd,
  }));
}

/**
 * Output-level model and usage, each returned only when it adds to what the run
 * card already shows: the run model and the usage of the last successful attempt.
 */
export function outputExtras(run) {
  const output = run.output;
  if (!output) return { model: null, usage: null };
  const lastOk = run.attempts.findLast((attempt) => attempt.outcome === 'ok');
  const sameUsage = (a, b) => Boolean(a && b)
    && a.input_tokens === b.input_tokens && a.output_tokens === b.output_tokens;
  return {
    model: output.model !== run.model ? output.model : null,
    usage: output.usage && !sameUsage(output.usage, lastOk?.usage) ? output.usage : null,
  };
}

/** Hard failures and missing rows of a run, tagged by kind. */
export function runIssues(run) {
  if (!run.checks) return [];
  return [
    ...run.checks.hard_failures.map((issue) => ({ kind: 'hard', issue })),
    ...run.checks.missing_rows.map((issue) => ({ kind: 'missing', issue })),
  ];
}

const SKIP_NOTES = {
  SOURCE_HARD_FAILURE: 'Not run: the source failed a hard check before any model call.',
  SOURCE_READ_ERROR: 'Not run: the source could not be read.',
  MODEL_HARD_FAILURE: 'Intentionally skipped: an initial extraction failed a hard check, so the document goes to review.',
  INITIAL_MODEL_FAILED: 'Not run: an initial model returned no usable answer.',
  INITIAL_CONSENSUS: 'Not needed: Models A and B agreed and passed source checks.',
};

/** Whether the Model C tie-breaker ran, and why not when it did not. */
export function recheckState(doc) {
  const run = doc.runs.find((candidate) => candidate.role === 'C') ?? null;
  if (run) {
    const triggers = doc.decision.reasons.filter((code) =>
      ['MODEL_DISAGREEMENT', 'LOW_CONFIDENCE', 'MISSING_SOURCE_ROWS'].includes(code));
    return { ran: true, run, triggers, note: 'Ran independently on the original input as tie-breaker.' };
  }
  const reason = doc.decision.reasons.find((code) => code in SKIP_NOTES);
  return {
    ran: false,
    run: null,
    triggers: [],
    skippedOnHardFailure: reason === 'MODEL_HARD_FAILURE',
    note: reason ? SKIP_NOTES[reason] : 'Not run.',
  };
}

/** Every issue code a document reported, from the source and from model checks. */
export function issueCodes(doc) {
  const codes = new Set(doc.source_failures.map((issue) => issue.code));
  for (const run of doc.runs) for (const { issue } of runIssues(run)) codes.add(issue.code);
  return codes;
}

export function summarizeInjection(injection) {
  const report = injection.report;
  return {
    id: injection.id,
    description: injection.description,
    expectedStatus: injection.expected_status,
    expectedIssue: injection.expected_issue,
    actualStatus: report.decision.status,
    statusMatches: report.decision.status === injection.expected_status,
    issueObserved: issueCodes(report).has(injection.expected_issue),
    modelCRan: report.runs.some((run) => run.role === 'C'),
    passed: injection.passed,
  };
}
