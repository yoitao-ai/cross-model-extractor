import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_installed_cli_runs_the_sample_and_injections(tmp_path):
    output = tmp_path / "report.json"
    executable = Path(sys.executable).with_name("cross-model-extractor")
    finished = subprocess.run(
        [str(executable), "run-sample", "--output", str(output)],
        cwd=ROOT,
        text=True,
        capture_output=True,
        check=True,
    )
    assert "Injected errors: 3/3 passed" in finished.stdout
    report = json.loads(output.read_text())
    assert report["schema_version"] == 1
    assert report["summary"]["status_counts"] == {
        "AUTO_PASS": 2,
        "AUTO_PASS_AFTER_RECHECK": 1,
        "NEEDS_REVIEW": 1,
        "MODEL_INCOMPLETE": 0,
    }
    assert report["summary"]["ledger"] == {
        "attempts": 7,
        "input_tokens": 1470,
        "output_tokens": 630,
        "estimated_cost_usd": 0,
        "unpriced_attempts": 0,
    }
    standard, shifted, two_formulas, conflict = report["documents"]
    assert standard["decision"]["selected_role"] == "A"
    assert shifted["decision"]["selected_role"] == "C"
    assert [formula["parent_cell"] for formula in two_formulas["decision"]["formulas"]] == [
        "B2",
        "B7",
    ]
    assert conflict["runs"] == []
    assert conflict["source_failures"][0]["cells"] == ["A3", "C3", "D3"]
    cases = {item["id"]: item for item in report["injected_errors"]}
    assert set(cases) == {"wrong_quantity", "dropped_component_row", "wrong_parent_code"}
    assert all(item["passed"] for item in cases.values())
    assert cases["wrong_quantity"]["report"]["decision"]["status"] == "NEEDS_REVIEW"
    assert cases["wrong_parent_code"]["report"]["decision"]["status"] == "NEEDS_REVIEW"
    dropped = cases["dropped_component_row"]["report"]
    assert dropped["decision"]["status"] == "AUTO_PASS_AFTER_RECHECK"
    assert dropped["runs"][0]["checks"]["missing_rows"][0]["rows"] == [5]


def test_online_cli_uses_provider_settings_and_writes_report(tmp_path, monkeypatch, example):
    from cross_model_extractor.cli import main

    calls = []

    class Provider:
        def __init__(self, model):
            self.model = model

        def extract(self, dump, catalog, prompt):
            calls.append(self.model)
            return example.answer

    monkeypatch.setattr("cross_model_extractor.cli.OpenAICompatibleProvider", Provider)
    output = tmp_path / "report.json"
    assert (
        main(
            [
                "run",
                str(example.path.parent),
                "--catalog",
                str(example.path.parent / "catalog.csv"),
                "--model-a",
                "model-first",
                "--model-b",
                "model-second",
                "--model-c",
                "model-third",
                "--output",
                str(output),
                "--price-a",
                "1",
                "2",
            ]
        )
        == 0
    )
    report = json.loads(output.read_text())
    assert report["summary"]["total_files"] == 4
    assert calls[:2] == ["model-first", "model-second"]
    assert report["documents"][0]["ledger"]["estimated_cost_usd"] == 0.0002
