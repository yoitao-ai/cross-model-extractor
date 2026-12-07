// Pure, DOM-free helpers that turn a schema version 1 report into view data.
// Every string taken from a report is returned unchanged; escaping is the
// renderer's job, and the renderer only uses DOM text APIs.

export const SCHEMA_VERSION = 1;

export const STATUSES = [
  'AUTO_PASS',
  'AUTO_PASS_AFTER_RECHECK',
  'NEEDS_REVIEW',
  'MODEL_INCOMPLETE',
];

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

export class ReportError extends Error {}

// ---------------------------------------------------------------- validation

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInteger = (value) => Number.isInteger(value);

function checkLedger(ledger, path, errors) {
  if (!isObject(ledger)) return errors.push(`${path} must be an object.`);
  for (const key of ['attempts', 'input_tokens', 'output_tokens', 'unpriced_attempts']) {
    if (!isInteger(ledger[key])) errors.push(`${path}.${key} must be an integer.`);
  }
  if (typeof ledger.estimated_cost_usd !== 'number') {
    errors.push(`${path}.estimated_cost_usd must be a number.`);
  }
}

function checkDocument(doc, path, errors) {
  if (!isObject(doc)) return errors.push(`${path} must be an object.`);
  if (typeof doc.file !== 'string') errors.push(`${path}.file must be a string.`);
  for (const key of ['sheets', 'source_failures', 'runs']) {
    if (!Array.isArray(doc[key])) errors.push(`${path}.${key} must be an array.`);
  }
  if (typeof doc.checkpoint_hit !== 'boolean') errors.push(`${path}.checkpoint_hit must be a boolean.`);
  checkLedger(doc.ledger, `${path}.ledger`, errors);
  const decision = doc.decision;
  if (!isObject(decision)) return errors.push(`${path}.decision must be an object.`);
  if (!STATUSES.includes(decision.status)) {
    errors.push(`${path}.decision.status has an unknown value.`);
  }
  if (!Array.isArray(decision.reasons)) errors.push(`${path}.decision.reasons must be an array.`);
  if (!Array.isArray(decision.formulas)) errors.push(`${path}.decision.formulas must be an array.`);
  (Array.isArray(doc.sheets) ? doc.sheets : []).forEach((sheet, index) => {
    const at = `${path}.sheets[${index}]`;
    if (!isObject(sheet) || typeof sheet.name !== 'string' || !Array.isArray(sheet.rows)) {
      errors.push(`${at} must have a string name and a rows array.`);
    } else if (!sheet.rows.every((row) => isObject(row) && isInteger(row.number) && isObject(row.cells))) {
      errors.push(`${at}.rows must hold objects with an integer number and a cells object.`);
    }
  });
  (Array.isArray(doc.runs) ? doc.runs : []).forEach((run, index) => {
    if (!isObject(run) || !['A', 'B', 'C'].includes(run.role) || !Array.isArray(run.attempts)) {
      errors.push(`${path}.runs[${index}] must have a role of A, B or C and an attempts array.`);
    }
  });
}

/** Validate a parsed report. Returns the same object or throws ReportError. */
export function validateReport(data) {
  if (!isObject(data)) throw new ReportError('The report must be a JSON object.');
  if (data.schema_version !== SCHEMA_VERSION) {
    const found = JSON.stringify(data.schema_version ?? null);
    throw new ReportError(
      `Unsupported schema_version ${found}. This viewer reads schema_version ${SCHEMA_VERSION}.`,
    );
  }
  const errors = [];
  const summary = data.summary;
  if (!isObject(summary)) {
    errors.push('summary must be an object.');
  } else {
    for (const key of ['total_files', 'processed_files', 'checkpoint_hits']) {
      if (!isInteger(summary[key])) errors.push(`summary.${key} must be an integer.`);
    }
    if (!isObject(summary.status_counts)) {
      errors.push('summary.status_counts must be an object.');
    } else {
      for (const status of STATUSES) {
        if (!isInteger(summary.status_counts[status])) {
          errors.push(`summary.status_counts.${status} must be an integer.`);
        }
      }
    }
    checkLedger(summary.ledger, 'summary.ledger', errors);
    checkLedger(summary.current_run_ledger, 'summary.current_run_ledger', errors);
  }
  if (!Array.isArray(data.documents)) {
    errors.push('documents must be an array.');
  } else {
    data.documents.forEach((doc, index) => checkDocument(doc, `documents[${index}]`, errors));
  }
  if (!Array.isArray(data.injected_errors)) {
    errors.push('injected_errors must be an array.');
  } else {
    data.injected_errors.forEach((item, index) => {
      const at = `injected_errors[${index}]`;
      if (!isObject(item)) return errors.push(`${at} must be an object.`);
      for (const key of ['id', 'description', 'expected_issue']) {
        if (typeof item[key] !== 'string') errors.push(`${at}.${key} must be a string.`);
      }
      if (!STATUSES.includes(item.expected_status)) errors.push(`${at}.expected_status has an unknown value.`);
      if (typeof item.passed !== 'boolean') errors.push(`${at}.passed must be a boolean.`);
      checkDocument(item.report, `${at}.report`, errors);
    });
  }
  if (errors.length) {
    const shown = errors.slice(0, 6);
    if (errors.length > shown.length) shown.push(`…and ${errors.length - shown.length} more.`);
    throw new ReportError(`The report does not match the expected shape:\n${shown.join('\n')}`);
  }
  return data;
}

/** Parse JSON text and validate it. Throws ReportError with a readable message. */
export function parseReport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new ReportError(`The file is not valid JSON: ${error.message}`);
  }
  return validateReport(data);
}

// ---------------------------------------------------------------- formatting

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

/** 1 -> "A", 27 -> "AA". */
export function columnLetters(number) {
  let letters = '';
  for (let n = number; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

/** Parse an unqualified A1 address such as "C4". Returns null for anything else. */
export function parseA1(address) {
  const match = /^([A-Z]{1,3})([1-9]\d*)$/.exec(String(address));
  return match ? { column: match[1], row: Number(match[2]) } : null;
}

/** Column letters from A to the widest populated column of a sheet. */
export function sheetColumns(sheet) {
  let widest = 0;
  for (const row of sheet.rows) {
    for (const key of Object.keys(row.cells)) {
      if (/^[A-Z]{1,3}$/.test(key)) widest = Math.max(widest, columnNumber(key));
    }
  }
  return Array.from({ length: widest }, (_, index) => columnLetters(index + 1));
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
  const existingRows = new Set(sheet ? sheet.rows.map((row) => row.number) : []);
  const width = sheet ? sheetColumns(sheet).length : 0;
  for (const number of rows) {
    if (existingRows.has(number)) result.rows.push(number);
    else result.missing.push({ kind: 'row', label: `Row ${number}` });
  }
  for (const address of cells) {
    const parsed = parseA1(address);
    if (parsed && existingRows.has(parsed.row) && columnNumber(parsed.column) <= width) {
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
