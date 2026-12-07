from dataclasses import replace

import pytest
from openpyxl import Workbook

from cross_model_extractor.loader import load_sheets
from cross_model_extractor.models import CatalogItem
from cross_model_extractor.verifier import index_source, verify


def test_valid_extraction_passes(example):
    source = index_source(example.sheets, example.catalog)
    assert not source.failures
    assert verify(source, example.answer).passed


def test_amount_must_come_from_parts_column(example):
    (sheet,) = example.sheets
    rows = tuple(
        replace(row, cells={**row.cells, "B": "54"}) if row.number == 4 else row
        for row in sheet.rows
    )
    source = index_source((replace(sheet, rows=rows),), example.catalog)
    (formula,) = example.answer.formulas
    first, *rest = formula.components
    changed = replace(formula, components=(replace(first, parts=54), *rest))
    checks = verify(source, replace(example.answer, formulas=(changed,)))
    assert [(issue.code, issue.cells) for issue in checks.hard_failures] == [
        ("COMPONENT_PARTS_MISMATCH", ("C4",)),
        ("SUM_MISMATCH", ()),
    ]


@pytest.mark.parametrize(
    ("code", "expected"),
    [
        ("I-999", {"CATALOG_MATCH", "COMPONENT_CODE_MISMATCH"}),
        ("I-202", {"COMPONENT_CODE_MISMATCH"}),
    ],
)
def test_invented_or_wrong_component_code_fails(example, code, expected):
    (formula,) = example.answer.formulas
    first, *rest = formula.components
    changed = replace(formula, components=(replace(first, code=code), *rest))
    checks = verify(
        index_source(example.sheets, example.catalog), replace(example.answer, formulas=(changed,))
    )
    assert {issue.code for issue in checks.hard_failures} == expected


def test_catalog_match_must_be_unique_for_parent_and_component(example):
    catalog = (
        *example.catalog,
        CatalogItem(" i-201 ", "Duplicate"),
        CatalogItem("f-101", "Other formula"),
    )
    source = index_source(example.sheets, catalog)
    assert [(issue.code, issue.cells) for issue in source.failures] == [
        ("CATALOG_MATCH", ("B2",)),
        ("CATALOG_MATCH", ("A4",)),
    ]
    assert verify(source, example.answer).hard_failures == source.failures


@pytest.mark.parametrize(
    "changes", [{"parent_code": "F-102"}, {"parent_cell": "A2"}, {"sheet": "01_STANDARD"}]
)
def test_parent_must_match_exact_sheet_cell_and_code(example, changes):
    (formula,) = example.answer.formulas
    output = replace(example.answer, formulas=(replace(formula, **changes),))
    checks = verify(index_source(example.sheets, example.catalog), output)
    assert checks.hard_failures[0].code == "PARENT_MISMATCH"


@pytest.mark.parametrize("drop", [0, 1, 2])
def test_missing_first_middle_or_final_row_is_recoverable(example, drop):
    (formula,) = example.answer.formulas
    changed = replace(
        formula,
        components=tuple(item for slot, item in enumerate(formula.components) if slot != drop),
    )
    checks = verify(
        index_source(example.sheets, example.catalog), replace(example.answer, formulas=(changed,))
    )
    assert not checks.hard_failures
    (issue,) = checks.missing_rows
    assert issue.code == "MISSING_COMPONENT_ROW"
    assert issue.rows == (drop + 4,)
    assert issue.cells == (f"A{drop + 4}", f"C{drop + 4}")


def test_whole_formula_omission_is_detected(example):
    checks = verify(
        index_source(example.sheets, example.catalog), replace(example.answer, formulas=())
    )
    assert not checks.hard_failures
    (issue,) = checks.missing_rows
    assert issue.code == "MISSING_FORMULA"
    assert issue.rows == (2, 4, 5, 6)


def test_duplicate_and_cross_block_component_rows_fail(example):
    (formula,) = example.answer.formulas
    first, *_ = formula.components
    changed = replace(formula, components=(*formula.components, first, replace(first, row=7)))
    checks = verify(
        index_source(example.sheets, example.catalog), replace(example.answer, formulas=(changed,))
    )
    assert [
        issue.rows for issue in checks.hard_failures if issue.code == "UNEXPECTED_COMPONENT_ROW"
    ] == [(4,), (7,)]


def test_sum_tolerance_applies_to_decimal_total(example):
    (sheet,) = example.sheets
    rows = tuple(
        replace(row, cells={**row.cells, "C": "14.9999"}) if row.number == 6 else row
        for row in sheet.rows
    )
    sheets = (replace(sheet, rows=rows),)
    assert index_source(sheets, example.catalog).failures[0].code == "SOURCE_SUM_MISMATCH"
    assert not index_source(sheets, example.catalog, 0.0001).failures


def test_percent_formatted_xlsx_amounts_are_normalized(tmp_path, example):
    path = tmp_path / "trial.xlsx"
    book = Workbook()
    sheet = book.active
    sheet.title = example.path.stem
    for row, values in enumerate(
        (
            ("Heading",),
            ("Formula Code", "F-101"),
            ("Item Code", "", "Parts"),
            ("I-201", "", 0.55),
            ("I-202", "", 0.3),
            ("I-203", "", 0.15),
        ),
        1,
    ):
        sheet.append(values)
        if row >= 4:
            sheet[f"C{row}"].number_format = "0%"
    book.save(path)
    book.close()
    source = index_source(load_sheets(path), example.catalog)
    assert not source.failures
    assert verify(source, example.answer).passed


def test_xlsx_integer_codes_match_equivalent_catalog_strings(tmp_path, example):
    path = tmp_path / "trial.xlsx"
    book = Workbook()
    sheet = book.active
    sheet.title = example.path.stem
    for values in (
        ("Heading",),
        ("Formula Code", 101),
        ("Item Code", "Parts"),
        (201, 55),
        (202, 30),
        (203, 15),
    ):
        sheet.append(values)
    book.save(path)
    book.close()
    catalog = tuple(replace(item, code=item.code.split("-")[1]) for item in example.catalog)
    (formula,) = example.answer.formulas
    formula = replace(
        formula,
        parent_code="101",
        components=tuple(
            replace(item, code=item.code.split("-")[1]) for item in formula.components
        ),
    )
    source = index_source(load_sheets(path), catalog)
    assert verify(source, replace(example.answer, formulas=(formula,))).passed
