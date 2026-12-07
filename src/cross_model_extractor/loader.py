"""Read original spreadsheet coordinates and build a JSON prompt payload."""

import csv
import json
import re
from dataclasses import asdict
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

from openpyxl import load_workbook
from openpyxl.utils.cell import get_column_letter
from openpyxl.worksheet.formula import ArrayFormula, DataTableFormula

from .models import CatalogItem, CellValue, SourceRow, SourceSheet

SUPPORTED_SUFFIXES = {".csv", ".xlsx"}
REFERENCE_NAMES = re.compile(r"^(catalog|dictionary|lookup|reference)(?:$|[ _:-])", re.I)
PERCENT_FORMAT = re.compile(
    r"""
    (?:
        "[^"]*"        # quoted literal
        | \[[^]]*\]    # locale, condition, or color
        | [\\_*].      # escaped, padded, or repeated character
        | [^";%\[\\_*] # ordinary characters before the section separator
    )*%
    """,
    re.VERBOSE,
)


def load_sheets(path: Path) -> tuple[SourceSheet, ...]:
    suffix = path.suffix.lower()
    if suffix == ".csv":
        with path.open(encoding="utf-8-sig", newline="") as stream:
            rows = tuple(
                SourceRow(number, cells)
                for number, values in enumerate(csv.reader(stream, strict=True), 1)
                if (
                    cells := {
                        get_column_letter(column): value
                        for column, value in enumerate(values, 1)
                        if value != ""
                    }
                )
            )
        return (SourceSheet(path.stem, rows, bool(REFERENCE_NAMES.match(path.stem))),)
    if suffix != ".xlsx":
        raise ValueError("Source files must use .csv or .xlsx.")

    workbook = load_workbook(path, read_only=True, data_only=False)
    try:
        sheets = []
        for worksheet in workbook.worksheets:
            worksheet.reset_dimensions()
            rows = []
            for number, row in enumerate(worksheet.iter_rows(), 1):
                cells = {
                    get_column_letter(column): _cell_value(cell.value)
                    for column, cell in enumerate(row, 1)
                    if cell.value is not None
                }
                if cells:
                    percentages = tuple(
                        cell.column_letter
                        for cell in row
                        if isinstance(cell.value, (int, float))
                        and not isinstance(cell.value, bool)
                        and PERCENT_FORMAT.match(cell.number_format)
                    )
                    rows.append(SourceRow(number, cells, percentages))
            sheets.append(
                SourceSheet(
                    worksheet.title, tuple(rows), bool(REFERENCE_NAMES.match(worksheet.title))
                )
            )
        return tuple(sheets)
    finally:
        workbook.close()


def _cell_value(value: object) -> CellValue:
    if isinstance(value, (str, int, float, date, time, timedelta)):
        return value
    if isinstance(value, ArrayFormula):
        return value.text if value.text is not None else f"ArrayFormula({value.ref})"
    if isinstance(value, DataTableFormula):
        return f"DataTableFormula({dict(value)})"
    return str(value)


def load_catalog(path: Path) -> tuple[CatalogItem, ...]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        if reader.fieldnames != ["code", "name"]:
            raise ValueError("Catalog CSV must start with the code,name header.")
        items = []
        for row in reader:
            code = (row.get("code") or "").strip()
            name = (row.get("name") or "").strip()
            if None in row or not code or not name:
                raise ValueError(f"Invalid catalog record at line {reader.line_num}.")
            items.append(CatalogItem(code, name))
    if not items:
        raise ValueError("Catalog CSV has no entries.")
    return tuple(items)


def json_value(value: Any) -> str:
    if isinstance(value, (date, datetime, time)):
        return value.isoformat()
    if isinstance(value, timedelta):
        return str(value)
    raise TypeError(f"Unsupported JSON value type: {type(value).__name__}")


def make_sheet_dump(sheets: tuple[SourceSheet, ...], *, reference_cell_limit: int = 1500) -> str:
    """Omit oversized reference rows from the prompt while preserving the source."""
    payload = []
    for sheet in sheets:
        cell_count = sum(len(row.cells) for row in sheet.rows)
        truncated = sheet.is_reference and cell_count > reference_cell_limit
        payload.append(
            {
                "name": sheet.name,
                "is_reference": sheet.is_reference,
                "truncated": truncated,
                "source_row_count": len(sheet.rows),
                "rows": [] if truncated else [asdict(row) for row in sheet.rows],
            }
        )
    return json.dumps(payload, ensure_ascii=False, default=json_value, allow_nan=False)
