import json
from datetime import datetime
from zipfile import ZipFile

import pytest
from openpyxl import Workbook

from cross_model_extractor.loader import load_catalog, load_sheets, make_sheet_dump
from cross_model_extractor.models import CatalogItem


def test_csv_preserves_row_numbers_columns_and_strings(tmp_path):
    path = tmp_path / "Trial Sheet.csv"
    path.write_text('title\n\n,"0012","text, with comma"\n', encoding="utf-8-sig")
    (sheet,) = load_sheets(path)
    assert sheet.name == "Trial Sheet"
    assert [row.number for row in sheet.rows] == [1, 3]
    assert sheet.rows[1].cells == {"B": "0012", "C": "text, with comma"}


def test_xlsx_preserves_names_coordinates_and_raw_values(tmp_path):
    path = tmp_path / "trial.xlsx"
    book = Workbook()
    first = book.active
    first.title = "Trial - Formula"
    first["B4"] = "=1+2"
    first["C4"] = datetime(2025, 1, 2, 3, 4)
    first["D4"] = 0.7
    first["D4"].number_format = "0.00%"
    first["E4"] = False
    reference = book.create_sheet("Dictionary - ingredients")
    reference["A1"] = "Reference item"
    book.save(path)
    book.close()

    sheet, dictionary = load_sheets(path)
    assert sheet.name == "Trial - Formula"
    (row,) = sheet.rows
    assert row.number == 4
    assert row.cells == {"B": "=1+2", "C": datetime(2025, 1, 2, 3, 4), "D": 0.7, "E": False}
    assert row.percentage_columns == ("D",)
    assert dictionary.is_reference
    dump = json.loads(make_sheet_dump((sheet, dictionary)))
    assert dump[0]["rows"][0]["cells"]["C"] == "2025-01-02T03:04:00"


def test_xlsx_detects_only_real_percentages_in_first_format_section(tmp_path):
    path = tmp_path / "formats.xlsx"
    book = Workbook()
    for column, number_format in enumerate(
        ("#,##0%", "0.0%;[Red]-0.0%", "0.00%_)", '0";%"', '0";"%', r"0\%", "0;0%", "0_%"),
        1,
    ):
        cell = book.active.cell(1, column, 0.7)
        cell.number_format = number_format
    book.save(path)
    book.close()

    (sheet,) = load_sheets(path)
    assert sheet.rows[0].percentage_columns == ("A", "B", "C", "E")


def test_only_oversized_reference_sheets_are_omitted_from_prompts(tmp_path):
    path = tmp_path / "trial.xlsx"
    book = Workbook()
    formula = book.active
    formula.title = "Trial"
    dictionary = book.create_sheet("Lookup_codes")
    for sheet in (formula, dictionary):
        sheet.append(["code", "name"])
        sheet.append(["ITEM-X", "Leaf"])
    book.save(path)
    book.close()

    sheets = load_sheets(path)
    first, second = json.loads(make_sheet_dump(sheets, reference_cell_limit=3))
    assert len(first["rows"]) == 2 and first["truncated"] is False
    assert second == {
        "name": "Lookup_codes",
        "is_reference": True,
        "truncated": True,
        "source_row_count": 2,
        "rows": [],
    }
    assert len(sheets[1].rows) == 2


def test_catalog_keeps_duplicates_for_uniqueness_check(tmp_path):
    path = tmp_path / "catalog.csv"
    path.write_text("code,name\n ITEM-X , Leaf \nitem-x,Duplicate\n", encoding="utf-8")
    assert load_catalog(path) == (CatalogItem("ITEM-X", "Leaf"), CatalogItem("item-x", "Duplicate"))


@pytest.mark.parametrize("data", ["id,name\nX,Leaf\n", "code,name\nX\n", "code,name\nX, \n"])
def test_catalog_rejects_invalid_rows_or_header(tmp_path, data):
    path = tmp_path / "catalog.csv"
    path.write_text(data, encoding="utf-8")
    with pytest.raises(ValueError):
        load_catalog(path)


def test_unsupported_source_format(tmp_path):
    with pytest.raises(ValueError, match="CSV|csv"):
        load_sheets(tmp_path / "trial.xls")


def test_xlsx_loads_rows_outside_incorrect_dimension_hint(tmp_path):
    original = tmp_path / "original.xlsx"
    path = tmp_path / "trial.xlsx"
    book = Workbook()
    book.active["E12"] = "Kept"
    book.save(original)
    book.close()
    with ZipFile(original) as source, ZipFile(path, "w") as target:
        for entry in source.namelist():
            content = source.read(entry)
            if entry == "xl/worksheets/sheet1.xml":
                assert b'<dimension ref="E12:E12"' in content
                content = content.replace(b'<dimension ref="E12:E12"', b'<dimension ref="A1"')
            target.writestr(entry, content)
    (sheet,) = load_sheets(path)
    (row,) = sheet.rows
    assert row.number == 12 and row.cells == {"E": "Kept"}
