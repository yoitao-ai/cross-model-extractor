from dataclasses import dataclass
from pathlib import Path

import pytest

from cross_model_extractor.loader import load_catalog, load_sheets
from cross_model_extractor.models import (
    CatalogItem,
    ExtractedComponent,
    ExtractedFormula,
    ModelRunOutput,
    SourceSheet,
    TokenUsage,
)

SAMPLE_DATA = Path(__file__).resolve().parents[1] / "examples" / "sample_data"


@dataclass(frozen=True)
class Example:
    path: Path
    sheets: tuple[SourceSheet, ...]
    catalog: tuple[CatalogItem, ...]
    answer: ModelRunOutput


@pytest.fixture
def example() -> Example:
    path = SAMPLE_DATA / "01_standard.csv"
    formula = ExtractedFormula(
        path.stem,
        "B2",
        "F-101",
        (
            ExtractedComponent(4, "I-201", 55),
            ExtractedComponent(5, "I-202", 30),
            ExtractedComponent(6, "I-203", 15),
        ),
    )
    return Example(
        path,
        load_sheets(path),
        load_catalog(SAMPLE_DATA / "catalog.csv"),
        ModelRunOutput("fixture", 95, (formula,), TokenUsage(100, 50)),
    )
