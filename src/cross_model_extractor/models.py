"""Source, model, and report types."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from enum import StrEnum
from typing import Literal, TypedDict

CellValue = str | int | float | bool | date | datetime | time | timedelta
ModelRole = Literal["A", "B", "C"]


class Status(StrEnum):
    AUTO_PASS = "AUTO_PASS"
    AUTO_PASS_AFTER_RECHECK = "AUTO_PASS_AFTER_RECHECK"
    NEEDS_REVIEW = "NEEDS_REVIEW"
    MODEL_INCOMPLETE = "MODEL_INCOMPLETE"


@dataclass(frozen=True)
class SourceRow:
    number: int
    cells: dict[str, CellValue]
    percentage_columns: tuple[str, ...] = ()


@dataclass(frozen=True)
class SourceSheet:
    name: str
    rows: tuple[SourceRow, ...]
    is_reference: bool = False


@dataclass(frozen=True)
class CatalogItem:
    code: str
    name: str


@dataclass(frozen=True)
class ExtractedComponent:
    row: int
    code: str
    parts: float


@dataclass(frozen=True)
class ExtractedFormula:
    sheet: str
    parent_cell: str
    parent_code: str
    components: tuple[ExtractedComponent, ...]


@dataclass(frozen=True)
class TokenUsage:
    input_tokens: int
    output_tokens: int

    def __post_init__(self) -> None:
        if any(
            type(value) is not int or value < 0 for value in (self.input_tokens, self.output_tokens)
        ):
            raise ValueError("Token counts must be nonnegative integers.")


@dataclass(frozen=True)
class ModelRunOutput:
    model: str
    confidence: float
    formulas: tuple[ExtractedFormula, ...]
    usage: TokenUsage | None = None

    def __post_init__(self) -> None:
        if isinstance(self.confidence, bool) or not 0 <= self.confidence <= 100:
            raise ValueError("Confidence must be between 0 and 100.")


@dataclass(frozen=True)
class SourceCheckIssue:
    code: str
    message: str
    sheet: str | None = None
    rows: tuple[int, ...] = ()
    cells: tuple[str, ...] = ()


@dataclass(frozen=True)
class SourceCheckResult:
    hard_failures: tuple[SourceCheckIssue, ...]
    missing_rows: tuple[SourceCheckIssue, ...]

    @property
    def passed(self) -> bool:
        return not (self.hard_failures or self.missing_rows)


@dataclass(frozen=True)
class ReconciliationDecision:
    status: Status
    reasons: tuple[str, ...]
    selected_role: ModelRole | None = None
    formulas: tuple[ExtractedFormula, ...] = ()


class Ledger(TypedDict):
    attempts: int
    input_tokens: int
    output_tokens: int
    estimated_cost_usd: float
    unpriced_attempts: int


class DocumentReport(TypedDict):
    file: str
    sheets: list[dict]
    source_failures: list[dict]
    runs: list[dict]
    decision: dict
    ledger: Ledger
    checkpoint_hit: bool


class BatchSummary(TypedDict):
    total_files: int
    processed_files: int
    checkpoint_hits: int
    status_counts: dict[str, int]
    ledger: Ledger
    current_run_ledger: Ledger


class InjectedErrorReport(TypedDict):
    id: str
    description: str
    expected_status: Status
    expected_issue: str
    passed: bool
    report: DocumentReport


class BatchReport(TypedDict):
    schema_version: int
    summary: BatchSummary
    documents: list[DocumentReport]
    injected_errors: list[InjectedErrorReport]
