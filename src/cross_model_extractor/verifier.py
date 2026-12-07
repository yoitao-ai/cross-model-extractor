"""Verify claims against labeled formula blocks, original cells, and the catalog."""

import math
from collections import Counter
from dataclasses import dataclass
from decimal import Decimal, DecimalException

from openpyxl.utils.cell import column_index_from_string, get_column_letter

from .models import (
    CatalogItem,
    ExtractedComponent,
    ExtractedFormula,
    ModelRunOutput,
    SourceCheckIssue,
    SourceCheckResult,
    SourceRow,
    SourceSheet,
)

DEFAULT_TOLERANCE = 0.000001


def normalize_code(value: str) -> str:
    return value.strip().upper()


def _cell_code(value: object) -> str:
    if isinstance(value, str):
        return value.strip()
    if type(value) is int or (isinstance(value, float) and value.is_integer()):
        return str(int(value))
    return ""


def _columns(row: SourceRow, label: str) -> list[str]:
    return [
        column
        for column, value in row.cells.items()
        if isinstance(value, str) and value.strip().casefold() == label
    ]


def _parts(value: object, percentage: bool) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        text = str(value).strip()
        amount = Decimal(text.removesuffix("%").strip())
        if percentage:
            amount *= 100
        parts = float(amount)
    except (DecimalException, OverflowError, ValueError):
        return None
    return parts if math.isfinite(parts) and parts >= 0 else None


def _total(components: tuple[ExtractedComponent, ...]) -> Decimal:
    return sum((Decimal(str(component.parts)) for component in components), Decimal(0))


@dataclass(frozen=True)
class _SourceFormula:
    formula: ExtractedFormula
    parent_row: int
    code_column: str
    parts_column: str


@dataclass(frozen=True)
class SourceIndex:
    formulas: dict[tuple[str, str], _SourceFormula]
    failures: tuple[SourceCheckIssue, ...]
    catalog_counts: Counter[str]
    tolerance: Decimal


def index_source(
    sheets: tuple[SourceSheet, ...],
    catalog: tuple[CatalogItem, ...],
    tolerance: float = DEFAULT_TOLERANCE,
) -> SourceIndex:
    if not math.isfinite(tolerance) or tolerance < 0:
        raise ValueError("Sum tolerance must be finite and nonnegative.")
    sum_tolerance = Decimal(str(tolerance))
    catalog_counts = Counter(normalize_code(item.code) for item in catalog)
    formulas = {}
    failures = []
    for sheet in sheets:
        if sheet.is_reference:
            continue
        starts = [index for index, row in enumerate(sheet.rows) if _columns(row, "formula code")]
        for start, end in zip(starts, starts[1:] + [len(sheet.rows)]):
            entry, issues = _index_block(
                sheet.name, sheet.rows[start:end], catalog_counts, sum_tolerance
            )
            failures.extend(issues)
            if entry is not None:
                formulas[(sheet.name, entry.formula.parent_cell)] = entry
    if not formulas and not failures:
        failures.append(SourceCheckIssue("NO_FORMULAS", "No labeled formula blocks were found."))
    return SourceIndex(formulas, tuple(failures), catalog_counts, sum_tolerance)


def _index_block(
    sheet: str,
    rows: tuple[SourceRow, ...],
    catalog: Counter[str],
    tolerance: Decimal,
) -> tuple[_SourceFormula | None, list[SourceCheckIssue]]:
    parent, *table = rows
    labels = _columns(parent, "formula code")
    if len(labels) != 1:
        return None, [
            SourceCheckIssue(
                "AMBIGUOUS_SOURCE",
                "The row contains several formula labels.",
                sheet,
                (parent.number,),
                tuple(f"{column}{parent.number}" for column in labels),
            )
        ]
    parent_column = get_column_letter(column_index_from_string(labels[0]) + 1)
    parent_cell = f"{parent_column}{parent.number}"
    parent_code = _cell_code(parent.cells.get(parent_column))
    if not parent_code:
        return None, [
            SourceCheckIssue(
                "INVALID_SOURCE_PARENT",
                "The formula label has no adjacent code.",
                sheet,
                (parent.number,),
                (parent_cell,),
            )
        ]

    header_index = next(
        (
            index
            for index, row in enumerate(table)
            if _columns(row, "item code") or _columns(row, "parts")
        ),
        None,
    )
    if header_index is None:
        return None, [
            SourceCheckIssue(
                "MISSING_SOURCE_HEADER",
                "The formula has no item code and parts header.",
                sheet,
                (parent.number,),
                (parent_cell,),
            )
        ]
    header = table[header_index]
    code_columns = _columns(header, "item code")
    parts_columns = _columns(header, "parts")
    if len(code_columns) != 1 or len(parts_columns) != 1:
        return None, [
            SourceCheckIssue(
                "AMBIGUOUS_SOURCE",
                "The header must identify one item code and one parts column.",
                sheet,
                (header.number,),
                tuple(f"{column}{header.number}" for column in code_columns + parts_columns),
            )
        ]

    code_column, parts_column = code_columns[0], parts_columns[0]
    failures = []
    if catalog[normalize_code(parent_code)] != 1:
        failures.append(_catalog_issue(parent_code, sheet, parent.number, parent_cell))
    components = []
    for row in table[header_index + 1 :]:
        raw_code, amount = row.cells.get(code_column), row.cells.get(parts_column)
        if raw_code is None and amount is None:
            continue
        code = _cell_code(raw_code)
        if code.casefold() == "total":
            break
        cells = (f"{code_column}{row.number}", f"{parts_column}{row.number}")
        parts = _parts(amount, parts_column in row.percentage_columns)
        if not code or parts is None:
            failures.append(
                SourceCheckIssue(
                    "INVALID_SOURCE_COMPONENT",
                    "Expected an item code and nonnegative parts.",
                    sheet,
                    (row.number,),
                    cells,
                )
            )
            continue
        if catalog[normalize_code(code)] != 1:
            failures.append(_catalog_issue(code, sheet, row.number, cells[0]))
        components.append(ExtractedComponent(row.number, code, parts))

    formula = ExtractedFormula(sheet, parent_cell, parent_code, tuple(components))
    if abs(_total(formula.components) - 100) > tolerance:
        failures.append(
            SourceCheckIssue(
                "SOURCE_SUM_MISMATCH",
                "Source component parts do not add up to 100.",
                sheet,
                tuple(component.row for component in components) or (parent.number,),
            )
        )
    return _SourceFormula(formula, parent.number, code_column, parts_column), failures


def _catalog_issue(code: str, sheet: str, row: int, cell: str | None) -> SourceCheckIssue:
    return SourceCheckIssue(
        "CATALOG_MATCH",
        f"Code {code!r} must match one catalog entry.",
        sheet,
        (row,),
        (cell,) if cell else (),
    )


def verify(index: SourceIndex, output: ModelRunOutput) -> SourceCheckResult:
    if index.failures:
        return SourceCheckResult(index.failures, ())
    failures = []
    missing = []
    used = set()
    for formula in output.formulas:
        key = (formula.sheet, formula.parent_cell)
        source = index.formulas.get(key)
        if key in used:
            failures.append(
                SourceCheckIssue(
                    "DUPLICATE_FORMULA",
                    "The parent cell is claimed more than once.",
                    formula.sheet,
                    cells=(formula.parent_cell,),
                )
            )
            continue
        used.add(key)
        if source is None or normalize_code(formula.parent_code) != normalize_code(
            source.formula.parent_code
        ):
            failures.append(
                SourceCheckIssue(
                    "PARENT_MISMATCH",
                    "The parent code does not match the cited formula cell.",
                    formula.sheet,
                    (source.parent_row,) if source else (),
                    (formula.parent_cell,),
                )
            )
            continue
        row_failures, omitted = _verify_components(source, formula, index)
        failures.extend(row_failures)
        missing.extend(omitted)

    for key, source in index.formulas.items():
        if key not in used:
            missing.append(
                SourceCheckIssue(
                    "MISSING_FORMULA",
                    "The extraction omitted a source formula.",
                    source.formula.sheet,
                    (source.parent_row, *(item.row for item in source.formula.components)),
                    (source.formula.parent_cell,),
                )
            )
    return SourceCheckResult(tuple(failures), tuple(missing))


def _verify_components(
    source: _SourceFormula, formula: ExtractedFormula, index: SourceIndex
) -> tuple[list[SourceCheckIssue], list[SourceCheckIssue]]:
    expected = {component.row: component for component in source.formula.components}
    failures = []
    used = set()
    for component in formula.components:
        row, code, parts = component.row, component.code, component.parts
        code_cell = f"{source.code_column}{row}"
        parts_cell = f"{source.parts_column}{row}"
        if index.catalog_counts[normalize_code(code)] != 1:
            failures.append(_catalog_issue(code, formula.sheet, row, code_cell))
        reference = expected.get(row)
        if row in used or reference is None:
            failures.append(
                SourceCheckIssue(
                    "UNEXPECTED_COMPONENT_ROW",
                    "The component row is duplicated or outside the block.",
                    formula.sheet,
                    (row,),
                    (code_cell,),
                )
            )
        else:
            if normalize_code(code) != normalize_code(reference.code):
                failures.append(
                    SourceCheckIssue(
                        "COMPONENT_CODE_MISMATCH",
                        "The cited item code differs from the source.",
                        formula.sheet,
                        (row,),
                        (code_cell,),
                    )
                )
            if parts != reference.parts:
                failures.append(
                    SourceCheckIssue(
                        "COMPONENT_PARTS_MISMATCH",
                        "The cited parts differ from the source.",
                        formula.sheet,
                        (row,),
                        (parts_cell,),
                    )
                )
        used.add(row)

    omitted = sorted(expected.keys() - used)
    # A subtotal below 100 is expected when the only defect is omitted source rows.
    if (not omitted or failures) and abs(_total(formula.components) - 100) > index.tolerance:
        failures.append(
            SourceCheckIssue(
                "SUM_MISMATCH",
                "Extracted component parts do not add up to 100.",
                formula.sheet,
                tuple(sorted(used)),
            )
        )
    missing = [
        SourceCheckIssue(
            "MISSING_COMPONENT_ROW",
            "The extraction omitted a source component row.",
            formula.sheet,
            (row,),
            (f"{source.code_column}{row}", f"{source.parts_column}{row}"),
        )
        for row in omitted
    ]
    return failures, missing
