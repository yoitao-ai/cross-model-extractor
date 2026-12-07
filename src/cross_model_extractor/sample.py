"""Run scripted providers against the fictional inputs and three altered responses."""

import json
from dataclasses import replace
from pathlib import Path
from typing import Literal

from .loader import load_catalog
from .models import (
    BatchReport,
    CatalogItem,
    ExtractedComponent,
    ExtractedFormula,
    InjectedErrorReport,
    ModelRole,
    ModelRunOutput,
    Status,
    TokenUsage,
)
from .pipeline import BatchRunner, TokenPrice
from .providers import ScriptedProvider

ErrorCase = Literal["wrong_quantity", "dropped_component_row", "wrong_parent_code"]

SAMPLE_OUTPUTS = {
    "01_standard": (("B2", "F-101", ((4, "I-201", 55), (5, "I-202", 30), (6, "I-203", 15))),),
    "02_shifted": (("C2", "F-102", ((6, "I-201", 70), (7, "I-204", 30))),),
    "03_two_formulas": (
        ("B2", "F-103", ((4, "I-201", 80), (5, "I-202", 20))),
        ("B7", "F-104", ((9, "I-203", 25), (10, "I-204", 75))),
    ),
}
ERRORS: tuple[tuple[ErrorCase, str, Status, str], ...] = (
    (
        "wrong_quantity",
        "Model A changes the parts on row 4.",
        Status.NEEDS_REVIEW,
        "COMPONENT_PARTS_MISMATCH",
    ),
    (
        "dropped_component_row",
        "Model A omits row 5.",
        Status.AUTO_PASS_AFTER_RECHECK,
        "MISSING_COMPONENT_ROW",
    ),
    (
        "wrong_parent_code",
        "Model A cites a different catalog code in cell B2.",
        Status.NEEDS_REVIEW,
        "PARENT_MISMATCH",
    ),
)
ROLES: tuple[ModelRole, ...] = ("A", "B", "C")
OFFLINE_PRICES = {role: TokenPrice(0, 0) for role in ROLES}


def _provider(role: ModelRole, injection: ErrorCase | None = None) -> ScriptedProvider:
    model = f"offline-{role.lower()}"

    def extract(sheet_dump: str, catalog: tuple[CatalogItem, ...], prompt: str) -> ModelRunOutput:
        sheet = json.loads(sheet_dump)[0]["name"]
        formulas = tuple(
            ExtractedFormula(
                sheet,
                parent_cell,
                parent_code,
                tuple(ExtractedComponent(row, code, parts) for row, code, parts in components),
            )
            for parent_cell, parent_code, components in SAMPLE_OUTPUTS[sheet]
        )
        if role == "A" and injection is not None:
            (formula,) = formulas
            first, *rest = formula.components
            if injection == "wrong_quantity":
                formula = replace(formula, components=(replace(first, parts=54), *rest))
            elif injection == "dropped_component_row":
                formula = replace(formula, components=(first, rest[1]))
            else:
                formula = replace(formula, parent_code="F-102")
            formulas = (formula,)
        confidence = 80 if role == "B" and sheet == "02_shifted" else 95
        return ModelRunOutput(model, confidence, formulas, TokenUsage(210, 90))

    return ScriptedProvider(model, extract, injection or "sample")


def run_sample(data_dir: Path, output: Path) -> BatchReport:
    catalog_path = data_dir / "catalog.csv"
    paths = [data_dir / f"{stem}.csv" for stem in (*SAMPLE_OUTPUTS, "04_conflicting_values")]
    if output.resolve() == catalog_path.resolve():
        raise ValueError("The report path must differ from the catalog.")
    if not all(path.is_file() for path in paths):
        raise ValueError("The sample directory must contain all four fictional source files.")
    catalog = load_catalog(catalog_path)
    injections = []
    for identifier, description, expected_status, expected_issue in ERRORS:
        injected = BatchRunner(
            catalog,
            _provider("A", identifier),
            _provider("B"),
            _provider("C"),
            prices=OFFLINE_PRICES,
        ).run_document(paths[0])
        issues = {
            issue["code"]
            for run in injected["runs"]
            if run["checks"] is not None
            for key in ("hard_failures", "missing_rows")
            for issue in run["checks"][key]
        }
        expected_roles = ["A", "B", "C"] if identifier == "dropped_component_row" else ["A", "B"]
        injections.append(
            InjectedErrorReport(
                id=identifier,
                description=description,
                expected_status=expected_status,
                expected_issue=expected_issue,
                passed=injected["decision"]["status"] == expected_status
                and expected_issue in issues
                and [run["role"] for run in injected["runs"]] == expected_roles,
                report=injected,
            )
        )
    runner = BatchRunner(catalog, *(_provider(role) for role in ROLES), prices=OFFLINE_PRICES)
    return runner.run_batch(paths, output, checkpoints=False, injected_errors=injections)
