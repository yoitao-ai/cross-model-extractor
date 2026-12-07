// Runtime validation of a parsed schema version 1 report against
// docs/FRONTEND_CONTRACT.md. It checks every nested field the UI reads, so a
// report that passes can be rendered without null checks, and it reports
// failures with their JSON path.

import { SCHEMA_VERSION, STATUSES, type Report, type Status } from '../types/report';

export class ReportError extends Error {
  override name = 'ReportError';
}

type Errors = string[];
type Check = (value: unknown, path: string, errors: Errors) => void;
type Field = [key: string, test: (value: unknown) => boolean, kind: string];

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isInteger = (value: unknown) => Number.isInteger(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
const isBoolean = (value: unknown) => typeof value === 'boolean';
const isNullOr = (test: (value: unknown) => boolean) => (value: unknown) => value === null || test(value);
const oneOf = (options: readonly unknown[]) => (value: unknown) => options.includes(value);
const isCellValue = (value: unknown) => isString(value) || isNumber(value) || isBoolean(value);

const isStatus = oneOf(STATUSES) as (value: unknown) => value is Status;
const PASS_STATUSES: readonly Status[] = ['AUTO_PASS', 'AUTO_PASS_AFTER_RECHECK'];
const COLUMN = /^[A-Z]{1,3}$/;

// Each checker pushes readable, path-specific messages. Array checkers stop at
// the first bad item, so a huge malformed sheet cannot flood the error list.

function checkFields(value: unknown, path: string, errors: Errors, fields: Field[]): value is Record<string, unknown> {
  if (!isObject(value)) {
    errors.push(`${path} must be an object.`);
    return false;
  }
  for (const [key, test, kind] of fields) {
    if (!test(value[key])) errors.push(`${path}.${key} must be ${kind}.`);
  }
  return true;
}

function checkArray(value: unknown, path: string, errors: Errors, checkItem: Check): void {
  if (!Array.isArray(value)) {
    errors.push(`${path} must be an array.`);
    return;
  }
  const before = errors.length;
  for (let index = 0; index < value.length && errors.length === before; index += 1) {
    checkItem(value[index], `${path}[${index}]`, errors);
  }
}

const checkString: Check = (value, path, errors) => {
  if (!isString(value)) errors.push(`${path} must be a string.`);
};
const checkInteger: Check = (value, path, errors) => {
  if (!isInteger(value)) errors.push(`${path} must be an integer.`);
};

const checkLedger: Check = (ledger, path, errors) => {
  checkFields(ledger, path, errors, [
    ['attempts', isInteger, 'an integer'],
    ['input_tokens', isInteger, 'an integer'],
    ['output_tokens', isInteger, 'an integer'],
    ['estimated_cost_usd', isNumber, 'a number'],
    ['unpriced_attempts', isInteger, 'an integer'],
  ]);
};

const checkUsage: Check = (usage, path, errors) => {
  if (usage === null) return;
  checkFields(usage, path, errors, [
    ['input_tokens', isInteger, 'an integer'],
    ['output_tokens', isInteger, 'an integer'],
  ]);
};

const checkIssue: Check = (issue, path, errors) => {
  if (!checkFields(issue, path, errors, [
    ['code', isString, 'a string'],
    ['message', isString, 'a string'],
    ['sheet', isNullOr(isString), 'a string or null'],
  ])) return;
  checkArray(issue.rows, `${path}.rows`, errors, checkInteger);
  checkArray(issue.cells, `${path}.cells`, errors, checkString);
};

const checkComponent: Check = (component, path, errors) => {
  checkFields(component, path, errors, [
    ['row', isInteger, 'an integer'],
    ['code', isString, 'a string'],
    ['parts', isNumber, 'a number'],
  ]);
};

const checkFormula: Check = (formula, path, errors) => {
  if (!checkFields(formula, path, errors, [
    ['sheet', isString, 'a string'],
    ['parent_cell', isString, 'a string'],
    ['parent_code', isString, 'a string'],
  ])) return;
  checkArray(formula.components, `${path}.components`, errors, checkComponent);
};

const checkRow: Check = (row, path, errors) => {
  if (!checkFields(row, path, errors, [
    ['number', isInteger, 'an integer'],
    ['cells', isObject, 'an object'],
  ])) return;
  checkArray(row.percentage_columns, `${path}.percentage_columns`, errors, checkString);
  if (!isObject(row.cells)) return;
  for (const [column, value] of Object.entries(row.cells)) {
    if (!COLUMN.test(column)) {
      errors.push(`${path}.cells has a key "${column}" that is not a column letter.`);
      return;
    }
    if (!isCellValue(value)) {
      errors.push(`${path}.cells.${column} must be a string, number or boolean.`);
      return;
    }
  }
};

const checkSheet: Check = (sheet, path, errors) => {
  if (!checkFields(sheet, path, errors, [
    ['name', isString, 'a string'],
    ['is_reference', isBoolean, 'a boolean'],
  ])) return;
  checkArray(sheet.rows, `${path}.rows`, errors, checkRow);
};

const checkAttempt: Check = (attempt, path, errors) => {
  if (!checkFields(attempt, path, errors, [
    ['outcome', oneOf(['ok', 'transient_error', 'error']), 'ok, transient_error or error'],
    ['error', isNullOr(isString), 'a string or null'],
    ['estimated_cost_usd', isNullOr(isNumber), 'a number or null'],
  ])) return;
  checkUsage(attempt.usage, `${path}.usage`, errors);
};

const checkRun: Check = (run, path, errors) => {
  if (!checkFields(run, path, errors, [
    ['role', oneOf(['A', 'B', 'C']), 'A, B or C'],
    ['model', isString, 'a string'],
  ])) return;
  checkArray(run.attempts, `${path}.attempts`, errors, checkAttempt);
  if (run.output !== null && checkFields(run.output, `${path}.output`, errors, [
    ['model', isString, 'a string'],
    ['confidence', isNumber, 'a number'],
  ])) {
    checkArray(run.output.formulas, `${path}.output.formulas`, errors, checkFormula);
    checkUsage(run.output.usage, `${path}.output.usage`, errors);
  }
  if (run.checks !== null && checkFields(run.checks, `${path}.checks`, errors, [
    ['passed', isBoolean, 'a boolean'],
  ])) {
    checkArray(run.checks.hard_failures, `${path}.checks.hard_failures`, errors, checkIssue);
    checkArray(run.checks.missing_rows, `${path}.checks.missing_rows`, errors, checkIssue);
  }
};

function checkDecision(decision: unknown, runs: unknown, path: string, errors: Errors): void {
  if (!checkFields(decision, path, errors, [
    ['status', isStatus, 'a known status'],
    ['selected_role', isNullOr(oneOf(['A', 'C'])), 'A, C or null'],
  ])) return;
  checkArray(decision.reasons, `${path}.reasons`, errors, checkString);
  checkArray(decision.formulas, `${path}.formulas`, errors, checkFormula);
  const status = decision.status;
  if (!isStatus(status)) return;
  if (PASS_STATUSES.includes(status)) {
    if (decision.selected_role === null) {
      errors.push(`${path}.selected_role must be set for ${status}.`);
    } else if (Array.isArray(runs)
      && !runs.some((run) => isObject(run) && run.role === decision.selected_role)) {
      errors.push(`${path}.selected_role ${String(decision.selected_role)} has no matching run.`);
    }
    return;
  }
  if (decision.selected_role !== null) errors.push(`${path}.selected_role must be null for ${status}.`);
  if (Array.isArray(decision.formulas) && decision.formulas.length > 0) {
    errors.push(`${path}.formulas must be empty for ${status}.`);
  }
}

const checkDocument: Check = (doc, path, errors) => {
  if (!checkFields(doc, path, errors, [
    ['file', isString, 'a string'],
    ['checkpoint_hit', isBoolean, 'a boolean'],
  ])) return;
  checkArray(doc.sheets, `${path}.sheets`, errors, checkSheet);
  checkArray(doc.source_failures, `${path}.source_failures`, errors, checkIssue);
  checkArray(doc.runs, `${path}.runs`, errors, checkRun);
  checkLedger(doc.ledger, `${path}.ledger`, errors);
  checkDecision(doc.decision, doc.runs, `${path}.decision`, errors);
};

const checkInjection: Check = (item, path, errors) => {
  if (!checkFields(item, path, errors, [
    ['id', isString, 'a string'],
    ['description', isString, 'a string'],
    ['expected_status', isStatus, 'a known status'],
    ['expected_issue', isString, 'a string'],
    ['passed', isBoolean, 'a boolean'],
  ])) return;
  checkDocument(item.report, `${path}.report`, errors);
};

function checkSummary(summary: unknown, errors: Errors): void {
  if (!checkFields(summary, 'summary', errors, [
    ['total_files', isInteger, 'an integer'],
    ['processed_files', isInteger, 'an integer'],
    ['checkpoint_hits', isInteger, 'an integer'],
    ['status_counts', isObject, 'an object'],
  ])) return;
  const counts = summary.status_counts;
  if (isObject(counts)) {
    for (const status of STATUSES) {
      if (!isInteger(counts[status])) errors.push(`summary.status_counts.${status} must be an integer.`);
    }
  }
  checkLedger(summary.ledger, 'summary.ledger', errors);
  checkLedger(summary.current_run_ledger, 'summary.current_run_ledger', errors);
}

const MAX_SHOWN_ERRORS = 6;

/** Validate a parsed report. Returns it typed, or throws ReportError. */
export function validateReport(data: unknown): Report {
  if (!isObject(data)) throw new ReportError('The report must be a JSON object.');
  if (data.schema_version !== SCHEMA_VERSION) {
    const found = JSON.stringify(data.schema_version ?? null);
    throw new ReportError(
      `Unsupported schema_version ${found}. This viewer reads schema_version ${SCHEMA_VERSION}.`,
    );
  }
  const errors: Errors = [];
  checkSummary(data.summary, errors);
  checkArray(data.documents, 'documents', errors, checkDocument);
  checkArray(data.injected_errors, 'injected_errors', errors, checkInjection);
  if (errors.length > 0) {
    const shown = errors.slice(0, MAX_SHOWN_ERRORS);
    if (errors.length > shown.length) shown.push(`...and ${errors.length - shown.length} more.`);
    throw new ReportError(`The report does not match the expected shape:\n${shown.join('\n')}`);
  }
  return data as unknown as Report;
}

/** Parse JSON text and validate it. Throws ReportError with a readable message. */
export function parseReport(text: string): Report {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new ReportError(`The file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  return validateReport(data);
}
