"""Write the fictional CSV inputs without network access."""

import csv
from pathlib import Path

DATA = Path(__file__).resolve().parent / "sample_data"
COMPANY = ("Harbor Botanical Works",)
HEADER = ("Item Code", "Item Name", "Parts")

SAMPLES = {
    "catalog.csv": [
        ("code", "name"),
        ("F-101", "Morning Garden"),
        ("F-102", "Pier Walk"),
        ("F-103", "Glasshouse"),
        ("F-104", "Rain Study"),
        ("F-105", "Tide Study"),
        ("I-201", "Oat Base"),
        ("I-202", "Mint Leaf"),
        ("I-203", "Lemon Peel"),
        ("I-204", "Cedar Leaf"),
    ],
    "01_standard.csv": [
        COMPANY,
        ("Formula Code", "F-101"),
        HEADER,
        ("I-201", "Oat Base", 55),
        ("I-202", "Mint Leaf", 30),
        ("I-203", "Lemon Peel", 15),
        ("Total", "", 100),
    ],
    "02_shifted.csv": [
        COMPANY,
        ("", "Formula Code", "F-102"),
        ("Production notes",),
        (),
        ("", "", "Item Code", "Item Name", "", "Parts"),
        ("", "", "I-201", "Oat Base", "", "70%"),
        ("", "", "I-204", "Cedar Leaf", "", "30%"),
    ],
    "03_two_formulas.csv": [
        COMPANY,
        ("Formula Code", "F-103"),
        HEADER,
        ("I-201", "Oat Base", 80),
        ("I-202", "Mint Leaf", 20),
        (),
        ("Formula Code", "F-104"),
        HEADER,
        ("I-203", "Lemon Peel", 25),
        ("I-204", "Cedar Leaf", 75),
    ],
    "04_conflicting_values.csv": [
        COMPANY,
        ("Formula Code", "F-105"),
        (*HEADER, "Parts"),
        ("I-201", "Oat Base", 40, 45),
        ("I-204", "Cedar Leaf", 60, 55),
    ],
}


def main() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    for filename, rows in SAMPLES.items():
        with (DATA / filename).open("w", encoding="utf-8", newline="") as stream:
            csv.writer(stream, lineterminator="\n").writerows(rows)


if __name__ == "__main__":
    main()
