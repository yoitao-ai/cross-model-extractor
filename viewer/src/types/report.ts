// Schema version 1 of the report, as described in docs/FRONTEND_CONTRACT.md.
// Every field is present; nullable values are JSON null.

export const SCHEMA_VERSION = 1;

export const STATUSES = [
  'AUTO_PASS',
  'AUTO_PASS_AFTER_RECHECK',
  'NEEDS_REVIEW',
  'MODEL_INCOMPLETE',
] as const;

export type Status = (typeof STATUSES)[number];
export type Role = 'A' | 'B' | 'C';
export type SelectedRole = 'A' | 'C';
export type Outcome = 'ok' | 'transient_error' | 'error';
export type CellValue = string | number | boolean;

export interface Ledger {
  attempts: number;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number;
  unpriced_attempts: number;
}

export interface Summary {
  total_files: number;
  processed_files: number;
  checkpoint_hits: number;
  status_counts: Record<Status, number>;
  ledger: Ledger;
  current_run_ledger: Ledger;
}

export interface Row {
  number: number;
  /** Keyed by column letters such as A and AA. Blank cells are absent. */
  cells: Record<string, CellValue>;
  percentage_columns: string[];
}

export interface Sheet {
  name: string;
  is_reference: boolean;
  rows: Row[];
}

export interface Issue {
  code: string;
  message: string;
  sheet: string | null;
  rows: number[];
  cells: string[];
}

export interface Component {
  row: number;
  code: string;
  parts: number;
}

export interface Formula {
  sheet: string;
  parent_cell: string;
  parent_code: string;
  components: Component[];
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
}

export interface Attempt {
  outcome: Outcome;
  error: string | null;
  usage: Usage | null;
  estimated_cost_usd: number | null;
}

export interface Output {
  model: string;
  confidence: number;
  formulas: Formula[];
  usage: Usage | null;
}

export interface Checks {
  passed: boolean;
  hard_failures: Issue[];
  missing_rows: Issue[];
}

export interface ModelRun {
  role: Role;
  model: string;
  attempts: Attempt[];
  output: Output | null;
  checks: Checks | null;
}

export interface Decision {
  status: Status;
  reasons: string[];
  selected_role: SelectedRole | null;
  formulas: Formula[];
}

export interface DocumentReport {
  file: string;
  sheets: Sheet[];
  source_failures: Issue[];
  runs: ModelRun[];
  decision: Decision;
  ledger: Ledger;
  checkpoint_hit: boolean;
}

export interface Injection {
  id: string;
  description: string;
  expected_status: Status;
  expected_issue: string;
  passed: boolean;
  report: DocumentReport;
}

export interface Report {
  schema_version: typeof SCHEMA_VERSION;
  summary: Summary;
  documents: DocumentReport[];
  injected_errors: Injection[];
}
