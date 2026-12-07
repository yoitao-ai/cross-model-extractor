// Pure, DOM-free helpers that turn a validated report into view data. Every
// string taken from a report is returned unchanged: React renders it as text.

import type {
  CellValue,
  DocumentReport,
  Row,
  Formula,
  Injection,
  Issue,
  Ledger,
  ModelRun,
  Outcome,
  Role,
  Sheet,
  Status,
  Usage,
} from '../types/report';

export type Tone = 'pass' | 'recheck' | 'review' | 'incomplete';

export const STATUS_META: Record<Status, { label: string; tone: Tone; glyph: string }> = {
  AUTO_PASS: { label: 'Passed', tone: 'pass', glyph: '✓' },
  AUTO_PASS_AFTER_RECHECK: { label: 'Passed after recheck', tone: 'recheck', glyph: '↻' },
  NEEDS_REVIEW: { label: 'Needs review', tone: 'review', glyph: '!' },
  MODEL_INCOMPLETE: { label: 'Model incomplete', tone: 'incomplete', glyph: '×' },
};

const REASON_LABELS: Record<string, string> = {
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

export const ROLE_LABELS: Record<Role, string> = { A: 'Model A', B: 'Model B', C: 'Model C' };

// Own keys only: a code such as "__proto__" must not reach an inherited value.
export const reasonLabel = (code: string): string =>
  (Object.hasOwn(REASON_LABELS, code) ? REASON_LABELS[code]! : code);

// ---------------------------------------------------------------- formatting

const integerFormat = new Intl.NumberFormat('en-US');
const costFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 4,
  maximumFractionDigits: 6,
});

export const formatInteger = (value: number): string =>
  (Number.isInteger(value) ? integerFormat.format(value) : '—');
export const formatCost = (value: number | null): string =>
  (typeof value === 'number' ? costFormat.format(value) : '—');
export const formatUsage = (usage: Usage): string =>
  `${formatInteger(usage.input_tokens)} in · ${formatInteger(usage.output_tokens)} out`;

/** Format a fraction such as 0.7 as "70%" without floating-point noise. */
export function formatPercent(fraction: number): string {
  return `${Number((fraction * 100).toPrecision(12))}%`;
}

export interface CellText {
  text: string;
  /** The raw value for a tooltip, when the text is a converted percentage. */
  raw: string | null;
}

/**
 * Display text for a cell. Numbers in a percentage column are fractions and
 * show as percentages, with the raw value kept for a tooltip.
 */
export function formatCell(value: CellValue | undefined, column: string, percentageColumns: readonly string[] = []): CellText {
  if (value === undefined) return { text: '', raw: null };
  if (typeof value === 'number' && percentageColumns.includes(column)) {
    return { text: formatPercent(value), raw: String(value) };
  }
  if (typeof value === 'boolean') return { text: value ? 'TRUE' : 'FALSE', raw: null };
  return { text: String(value), raw: null };
}

export function ledgerRows(ledger: Ledger): { key: keyof Ledger; label: string; value: string }[] {
  return [
    { key: 'attempts', label: 'Attempts', value: formatInteger(ledger.attempts) },
    { key: 'input_tokens', label: 'Input tokens', value: formatInteger(ledger.input_tokens) },
    { key: 'output_tokens', label: 'Output tokens', value: formatInteger(ledger.output_tokens) },
    { key: 'estimated_cost_usd', label: 'Estimated cost', value: formatCost(ledger.estimated_cost_usd) },
    { key: 'unpriced_attempts', label: 'Unpriced attempts', value: formatInteger(ledger.unpriced_attempts) },
  ];
}

// ---------------------------------------------------------------- spreadsheet grid

const COLUMN = /^[A-Z]{1,3}$/;

/** "A" -> 1, "AA" -> 27, "XFD" -> 16384. */
export function columnNumber(letters: string): number {
  let number = 0;
  for (const char of letters) number = number * 26 + (char.charCodeAt(0) - 64);
  return number;
}

/** Parse an unqualified A1 address such as "C4". Returns null for anything else. */
export function parseA1(address: string): { column: string; row: number } | null {
  const match = /^([A-Z]{1,3})([1-9]\d*)$/.exec(address);
  return match?.[1] && match[2] ? { column: match[1], row: Number(match[2]) } : null;
}

/** Grid columns are capped so one far-off cell cannot build a giant table. */
export const MAX_GRID_COLUMNS = 200;

/**
 * Populated column letters of a sheet in column order, such as A, B, AA, XFD.
 * Empty columns in between are skipped, so the cost is O(populated columns).
 * Returns at most `limit` columns and the number left out. Populated columns
 * listed in `keep`, such as cited cells' columns, are always in the window;
 * the first columns fill the rest of it.
 */
export function sheetColumns(
  sheet: Pick<Sheet, 'rows'>,
  limit = MAX_GRID_COLUMNS,
  keep: readonly string[] = [],
): { columns: string[]; hidden: number } {
  const letters = new Set<string>();
  for (const row of sheet.rows) {
    for (const key of Object.keys(row.cells)) {
      if (COLUMN.test(key)) letters.add(key);
    }
  }
  const all = [...letters].sort((a, b) => columnNumber(a) - columnNumber(b));
  if (all.length <= limit) return { columns: all, hidden: 0 };
  const shown = new Set([...new Set(keep)].filter((column) => letters.has(column)).slice(0, limit));
  for (const column of all) {
    if (shown.size >= limit) break;
    shown.add(column);
  }
  const columns = all.filter((column) => shown.has(column));
  return { columns, hidden: all.length - columns.length };
}

// ---------------------------------------------------------------- citations and highlights

export type Citation = Pick<Issue, 'sheet' | 'rows' | 'cells'>;

export interface MissingLocation {
  kind: 'sheet' | 'row' | 'cell';
  label: string;
}

export interface ResolvedCitation {
  sheet: string | null;
  documentLevel: boolean;
  sheetFound: boolean;
  rows: number[];
  cells: string[];
  missing: MissingLocation[];
}

/** A citation for an accepted or extracted formula: its parent cell and component rows. */
export function formulaCitation(formula: Formula): Citation {
  return {
    sheet: formula.sheet,
    rows: formula.components.map((component) => component.row),
    cells: [formula.parent_cell],
  };
}

export const hasLocation = (citation: Citation): boolean =>
  citation.sheet !== null || citation.rows.length > 0 || citation.cells.length > 0;

// Rows by number, built once per sheet object. A loaded report is never
// mutated, so the index stays valid; a new report brings new sheet objects.
const rowIndexes = new WeakMap<Pick<Sheet, 'rows'>, Map<number, Row>>();

export function rowIndex(sheet: Pick<Sheet, 'rows'>): Map<number, Row> {
  let index = rowIndexes.get(sheet);
  if (!index) {
    index = new Map(sheet.rows.map((row) => [row.number, row]));
    rowIndexes.set(sheet, index);
  }
  return index;
}

/**
 * Resolve an issue or formula citation against the document's source sheets.
 * Only locations that exist are returned for highlighting; anything else is
 * reported as missing so the UI can show it without inventing source rows.
 */
export function resolveCitation(doc: Pick<DocumentReport, 'sheets'>, citation: Citation): ResolvedCitation {
  const documentLevel = citation.sheet === null;
  const sheet = documentLevel ? undefined : doc.sheets.find((candidate) => candidate.name === citation.sheet);
  const result: ResolvedCitation = {
    sheet: sheet ? sheet.name : null,
    documentLevel,
    sheetFound: Boolean(sheet),
    rows: [],
    cells: [],
    missing: [],
  };
  if (!documentLevel && !sheet) result.missing.push({ kind: 'sheet', label: `Sheet "${citation.sheet}"` });
  // A cell exists only when its own row holds that column key. A blank cell is
  // absent from the row, while 0, false and "" are real values.
  const rowsByNumber = sheet ? rowIndex(sheet) : new Map<number, Row>();
  for (const number of citation.rows) {
    if (rowsByNumber.has(number)) result.rows.push(number);
    else result.missing.push({ kind: 'row', label: `Row ${number}` });
  }
  for (const address of citation.cells) {
    const parsed = parseA1(address);
    const row = parsed ? rowsByNumber.get(parsed.row) : undefined;
    if (parsed && row && Object.hasOwn(row.cells, parsed.column)) result.cells.push(address);
    else result.missing.push({ kind: 'cell', label: `Cell ${address}` });
  }
  return result;
}

// ---------------------------------------------------------------- runs

export interface TimelineEntry {
  number: number;
  outcome: Outcome;
  error: string | null;
  retry: boolean;
  usage: Usage | null;
  cost: number | null;
}

/** Attempts in order, with each retry that follows a transient error flagged. */
export function attemptTimeline(run: Pick<ModelRun, 'attempts'>): TimelineEntry[] {
  return run.attempts.map((attempt, index) => ({
    number: index + 1,
    outcome: attempt.outcome,
    error: attempt.error,
    retry: run.attempts[index - 1]?.outcome === 'transient_error',
    usage: attempt.usage,
    cost: attempt.estimated_cost_usd,
  }));
}

/**
 * Output-level model and usage, each returned only when it adds to what the run
 * card already shows: the run model and the usage of the last successful attempt.
 */
export function outputExtras(run: Pick<ModelRun, 'model' | 'attempts' | 'output'>): { model: string | null; usage: Usage | null } {
  const output = run.output;
  if (!output) return { model: null, usage: null };
  const lastOk = run.attempts.findLast((attempt) => attempt.outcome === 'ok');
  const same = (a: Usage | null, b: Usage | null | undefined) => Boolean(a && b)
    && a?.input_tokens === b?.input_tokens && a?.output_tokens === b?.output_tokens;
  return {
    model: output.model !== run.model ? output.model : null,
    usage: output.usage && !same(output.usage, lastOk?.usage) ? output.usage : null,
  };
}

const SKIP_NOTES: Record<string, string> = {
  SOURCE_HARD_FAILURE: 'Not run: the source failed a hard check before any model call.',
  SOURCE_READ_ERROR: 'Not run: the source could not be read.',
  MODEL_HARD_FAILURE: 'Intentionally skipped: an initial extraction failed a hard check, so the document goes to review.',
  INITIAL_MODEL_FAILED: 'Not run: an initial model returned no usable answer.',
  INITIAL_CONSENSUS: 'Not needed: Models A and B agreed and passed source checks.',
};

const RECHECK_TRIGGERS = ['MODEL_DISAGREEMENT', 'LOW_CONFIDENCE', 'MISSING_SOURCE_ROWS'];

export type RecheckState =
  | { ran: true; run: ModelRun; triggers: string[]; note: string }
  | { ran: false; skippedOnHardFailure: boolean; note: string };

/** Whether the Model C tie-breaker ran, and why not when it did not. */
export function recheckState(doc: Pick<DocumentReport, 'runs' | 'decision'>): RecheckState {
  const run = doc.runs.find((candidate) => candidate.role === 'C');
  if (run) {
    const triggers = doc.decision.reasons.filter((code) => RECHECK_TRIGGERS.includes(code));
    return { ran: true, run, triggers, note: 'Ran independently on the original input as tie-breaker.' };
  }
  const reason = doc.decision.reasons.find((code) => Object.hasOwn(SKIP_NOTES, code));
  return {
    ran: false,
    skippedOnHardFailure: reason === 'MODEL_HARD_FAILURE',
    note: (reason && SKIP_NOTES[reason]) ?? 'Not run.',
  };
}

// ---------------------------------------------------------------- injected errors

/** Every issue code a document reported, from the source and from model checks. */
export function issueCodes(doc: DocumentReport): Set<string> {
  const codes = new Set(doc.source_failures.map((issue) => issue.code));
  for (const run of doc.runs) {
    for (const issue of [...(run.checks?.hard_failures ?? []), ...(run.checks?.missing_rows ?? [])]) {
      codes.add(issue.code);
    }
  }
  return codes;
}

export function summarizeInjection(injection: Injection) {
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
