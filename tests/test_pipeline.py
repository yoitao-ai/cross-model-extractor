import json
from dataclasses import replace

import pytest

from cross_model_extractor.models import Status, TokenUsage
from cross_model_extractor.pipeline import BatchRunner, TokenPrice
from cross_model_extractor.providers import ProviderError, ScriptedProvider


def runner_for(example, *, responses=(), prices=None, revision="1"):
    calls = []
    overrides = iter(responses)

    def provider(role):
        def extract(dump, catalog, prompt):
            calls.append(role)
            if role == "A" and isinstance(error := next(overrides, None), ProviderError):
                raise error
            return replace(example.answer, model=f"model-{role.lower()}")

        return ScriptedProvider(role, extract, revision)

    runner = BatchRunner(
        example.catalog,
        provider("A"),
        provider("B"),
        provider("C"),
        prices=prices,
    )
    return runner, calls


def test_checkpoint_reuses_completed_files_without_new_usage(example, tmp_path):
    output = tmp_path / "report.json"
    first, calls = runner_for(example)
    produced = first.run_batch([example.path], output)
    assert calls == ["A", "B"]
    second, resumed_calls = runner_for(example)
    resumed = second.run_batch([example.path], output)
    assert resumed_calls == []
    assert resumed["documents"][0]["checkpoint_hit"]
    assert resumed["summary"]["checkpoint_hits"] == 1
    assert resumed["summary"]["processed_files"] == 0
    assert resumed["summary"]["ledger"] == produced["summary"]["ledger"]
    assert resumed["summary"]["current_run_ledger"]["attempts"] == 0
    assert json.loads(output.read_text())["documents"][0]["checkpoint_hit"]


def test_force_reruns_even_when_a_checkpoint_matches(example, tmp_path):
    output = tmp_path / "report.json"
    runner, calls = runner_for(example)
    runner.run_batch([example.path], output)
    report = runner.run_batch([example.path], output, force=True)
    assert calls == ["A", "B", "A", "B"]
    assert not report["documents"][0]["checkpoint_hit"]


def test_modified_file_and_provider_revision_invalidate_checkpoint(example, tmp_path):
    duplicate = tmp_path / example.path.name
    duplicate.write_bytes(example.path.read_bytes())
    output = tmp_path / "report.json"
    runner, calls = runner_for(example)
    runner.run_batch([duplicate], output)
    duplicate.write_bytes(duplicate.read_bytes() + b"\n")
    assert not runner.run_batch([duplicate], output)["documents"][0]["checkpoint_hit"]
    updated_runner, updated_calls = runner_for(example, revision="2")
    assert not updated_runner.run_batch([duplicate], output)["documents"][0]["checkpoint_hit"]
    assert calls == ["A", "B"] * 2 and updated_calls == ["A", "B"]


def test_corrupt_checkpoint_is_rebuilt(example, tmp_path):
    output = tmp_path / "report.json"
    runner, calls = runner_for(example)
    runner.run_batch([example.path], output)
    (checkpoint,) = (tmp_path / ".report-checkpoints").glob("*.json")
    checkpoint.write_text("{unfinished", encoding="utf-8")
    runner.run_batch([example.path], output)
    assert calls == ["A", "B"] * 2
    assert json.loads(checkpoint.read_text())["document"]["file"] == example.path.name


def test_resume_retains_completed_document_when_later_document_interrupts(example, tmp_path):
    first = tmp_path / example.path.name
    first.write_bytes(example.path.read_bytes())
    second = tmp_path / "second.csv"
    second.write_bytes(example.path.read_bytes())
    output = tmp_path / "report.json"
    runner, calls = runner_for(example)
    original = runner.run_document

    def interrupted(path):
        if path == second:
            raise KeyboardInterrupt
        return original(path)

    runner.run_document = interrupted
    with pytest.raises(KeyboardInterrupt):
        runner.run_batch([first, second], output)
    assert not output.exists()
    assert calls == ["A", "B"]
    fresh, new_calls = runner_for(example)
    report = fresh.run_batch([first, second], output)
    assert new_calls == ["A", "B"]
    assert [doc["checkpoint_hit"] for doc in report["documents"]] == [True, False]


def test_incomplete_document_is_rerun_on_resume(example, tmp_path):
    output = tmp_path / "report.json"
    fail = ProviderError("Try later", transient=True)
    runner, calls = runner_for(example, responses=(fail, fail))
    report = runner.run_batch([example.path], output)
    assert report["documents"][0]["decision"]["status"] == Status.MODEL_INCOMPLETE
    done = runner.run_batch([example.path], output)
    assert calls == ["A", "A", "B", "A", "B"]
    assert done["documents"][0]["decision"]["status"] == Status.AUTO_PASS


def test_usage_and_cost_include_retry_and_unknown_pricing(example, tmp_path):
    error = ProviderError("Try later", transient=True, usage=TokenUsage(10, 5))
    runner, calls = runner_for(example, responses=(error,), prices={"A": TokenPrice(2, 4)})
    report = runner.run_batch([example.path], tmp_path / "report.json")
    assert calls == ["A", "A", "B"]
    doc = report["documents"][0]
    assert doc["decision"]["status"] == Status.AUTO_PASS
    assert doc["ledger"] == {
        "attempts": 3,
        "input_tokens": 210,
        "output_tokens": 105,
        "estimated_cost_usd": pytest.approx(0.00044),
        "unpriced_attempts": 1,
    }
    assert [attempt["outcome"] for attempt in doc["runs"][0]["attempts"]] == [
        "transient_error",
        "ok",
    ]
    assert doc["runs"][1]["attempts"][0]["estimated_cost_usd"] is None


def test_corrupt_workbook_reports_source_failure_without_provider_calls(example, tmp_path):
    bad = tmp_path / "broken.xlsx"
    bad.write_text("not a workbook", encoding="utf-8")
    runner, calls = runner_for(example)
    report = runner.run_batch([bad, example.path], tmp_path / "report.json")
    (issue,) = report["documents"][0]["source_failures"]
    assert issue["code"] == "SOURCE_READ_ERROR"
    assert report["documents"][0]["decision"]["status"] == Status.NEEDS_REVIEW
    assert calls == ["A", "B"]
