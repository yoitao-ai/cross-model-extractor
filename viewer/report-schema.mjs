// Validation of a parsed schema version 1 report against docs/FRONTEND_CONTRACT.md.
// It checks every nested field the renderer reads, so a report that passes can
// be rendered without null checks, and reports failures with their JSON path.

export const SCHEMA_VERSION = 1;

export const STATUSES = [
  'AUTO_PASS',
  'AUTO_PASS_AFTER_RECHECK',
  'NEEDS_REVIEW',
  'MODEL_INCOMPLETE',
];

export class ReportError extends Error {}

// ---------------------------------------------------------------- validation

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInteger = (value) => Number.isInteger(value);
const isString = (value) => typeof value === 'string';
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isCellValue = (value) => isString(value) || isNumber(value) || typeof value === 'boolean';
const PASS_STATUSES = ['AUTO_PASS', 'AUTO_PASS_AFTER_RECHECK'];
const ROLES = ['A', 'B', 'C'];
const OUTCOMES = ['ok', 'transient_error', 'error'];

// Each checker pushes readable, path-specific messages and returns nothing.
// Array checkers stop at the first bad item so a huge malformed sheet cannot
// flood the error list.

function checkFields(value, path, errors, fields) {
  if (!isObject(value)) return errors.push(`${path} must be an object.`);
  for (const [key, test, kind] of fields) {
    if (!test(value[key])) errors.push(`${path}.${key} must be ${kind}.`);
  }
}

function checkArray(value, path, errors, checkItem) {
  if (!Array.isArray(value)) return errors.push(`${path} must be an array.`);
  const before = errors.length;
  for (let index = 0; index < value.length && errors.length === before; index += 1) {
    checkItem(value[index], `${path}[${index}]`, errors);
  }
}

const checkString = (value, path, errors) => isString(value) || errors.push(`${path} must be a string.`);
const checkInteger = (value, path, errors) => isInteger(value) || errors.push(`${path} must be an integer.`);

function checkLedger(ledger, path, errors) {
  checkFields(ledger, path, errors, [
    ['attempts', isInteger, 'an integer'],
    ['input_tokens', isInteger, 'an integer'],
    ['output_tokens', isInteger, 'an integer'],
    ['estimated_cost_usd', isNumber, 'a number'],
    ['unpriced_attempts', isInteger, 'an integer'],
  ]);
}

function checkUsage(usage, path, errors) {
  if (usage === null) return;
  checkFields(usage, path, errors, [
    ['input_tokens', isInteger, 'an integer'],
    ['output_tokens', isInteger, 'an integer'],
  ]);
}

function checkIssue(issue, path, errors) {
  checkFields(issue, path, errors, [
    ['code', isString, 'a string'],
    ['message', isString, 'a string'],
    ['sheet', (value) => value === null || isString(value), 'a string or null'],
  ]);
  if (!isObject(issue)) return;
  checkArray(issue.rows, `${path}.rows`, errors, checkInteger);
  checkArray(issue.cells, `${path}.cells`, errors, checkString);
}

function checkFormula(formula, path, errors) {
  checkFields(formula, path, errors, [
    ['sheet', isString, 'a string'],
    ['parent_cell', isString, 'a string'],
    ['parent_code', isString, 'a string'],
  ]);
  if (!isObject(formula)) return;
  checkArray(formula.components, `${path}.components`, errors, (component, at) =>
    checkFields(component, at, errors, [
      ['row', isInteger, 'an integer'],
      ['code', isString, 'a string'],
      ['parts', isNumber, 'a number'],
    ]));
}

function checkRow(row, path, errors) {
  checkFields(row, path, errors, [
    ['number', isInteger, 'an integer'],
    ['cells', isObject, 'an object'],
  ]);
  if (!isObject(row)) return;
  checkArray(row.percentage_columns, `${path}.percentage_columns`, errors, checkString);
  if (!isObject(row.cells)) return;
  for (const [column, value] of Object.entries(row.cells)) {
    if (!/^[A-Z]{1,3}$/.test(column)) return errors.push(`${path}.cells has a key "${column}" that is not a column letter.`);
    if (!isCellValue(value)) return errors.push(`${path}.cells.${column} must be a string, number or boolean.`);
  }
}

function checkSheet(sheet, path, errors) {
  checkFields(sheet, path, errors, [
    ['name', isString, 'a string'],
    ['is_reference', (value) => typeof value === 'boolean', 'a boolean'],
  ]);
  if (isObject(sheet)) checkArray(sheet.rows, `${path}.rows`, errors, checkRow);
}

function checkRun(run, path, errors) {
  checkFields(run, path, errors, [
    ['role', (value) => ROLES.includes(value), 'A, B or C'],
    ['model', isString, 'a string'],
  ]);
  if (!isObject(run)) return;
  checkArray(run.attempts, `${path}.attempts`, errors, (attempt, at) => {
    checkFields(attempt, at, errors, [
      ['outcome', (value) => OUTCOMES.includes(value), 'ok, transient_error or error'],
      ['error', (value) => value === null || isString(value), 'a string or null'],
      ['estimated_cost_usd', (value) => value === null || isNumber(value), 'a number or null'],
    ]);
    if (isObject(attempt)) checkUsage(attempt.usage, `${at}.usage`, errors);
  });
  if (run.output !== null) {
    checkFields(run.output, `${path}.output`, errors, [
      ['model', isString, 'a string'],
      ['confidence', isNumber, 'a number'],
    ]);
    if (isObject(run.output)) {
      checkArray(run.output.formulas, `${path}.output.formulas`, errors, checkFormula);
      checkUsage(run.output.usage, `${path}.output.usage`, errors);
    }
  }
  if (run.checks !== null) {
    checkFields(run.checks, `${path}.checks`, errors, [['passed', (value) => typeof value === 'boolean', 'a boolean']]);
    if (isObject(run.checks)) {
      checkArray(run.checks.hard_failures, `${path}.checks.hard_failures`, errors, checkIssue);
      checkArray(run.checks.missing_rows, `${path}.checks.missing_rows`, errors, checkIssue);
    }
  }
}

function checkDecision(decision, runs, path, errors) {
  checkFields(decision, path, errors, [
    ['status', (value) => STATUSES.includes(value), 'a known status'],
    ['selected_role', (value) => value === null || value === 'A' || value === 'C', 'A, C or null'],
  ]);
  if (!isObject(decision)) return;
  checkArray(decision.reasons, `${path}.reasons`, errors, checkString);
  checkArray(decision.formulas, `${path}.formulas`, errors, checkFormula);
  if (!STATUSES.includes(decision.status)) return;
  if (PASS_STATUSES.includes(decision.status)) {
    if (decision.selected_role === null) errors.push(`${path}.selected_role must be set for ${decision.status}.`);
    else if (Array.isArray(runs) && !runs.some((run) => run?.role === decision.selected_role)) {
      errors.push(`${path}.selected_role ${decision.selected_role} has no matching run.`);
    }
  } else {
    if (decision.selected_role !== null) errors.push(`${path}.selected_role must be null for ${decision.status}.`);
    if (Array.isArray(decision.formulas) && decision.formulas.length) {
      errors.push(`${path}.formulas must be empty for ${decision.status}.`);
    }
  }
}

function checkDocument(doc, path, errors) {
  checkFields(doc, path, errors, [
    ['file', isString, 'a string'],
    ['checkpoint_hit', (value) => typeof value === 'boolean', 'a boolean'],
  ]);
  if (!isObject(doc)) return;
  checkArray(doc.sheets, `${path}.sheets`, errors, checkSheet);
  checkArray(doc.source_failures, `${path}.source_failures`, errors, checkIssue);
  checkArray(doc.runs, `${path}.runs`, errors, checkRun);
  checkLedger(doc.ledger, `${path}.ledger`, errors);
  checkDecision(doc.decision, doc.runs, `${path}.decision`, errors);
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
  checkArray(data.documents, 'documents', errors, checkDocument);
  checkArray(data.injected_errors, 'injected_errors', errors, (item, at) => {
    checkFields(item, at, errors, [
      ['id', isString, 'a string'],
      ['description', isString, 'a string'],
      ['expected_status', (value) => STATUSES.includes(value), 'a known status'],
      ['expected_issue', isString, 'a string'],
      ['passed', (value) => typeof value === 'boolean', 'a boolean'],
    ]);
    if (isObject(item)) checkDocument(item.report, `${at}.report`, errors);
  });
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
