from dataclasses import replace

import pytest

from cross_model_extractor.loader import make_sheet_dump
from cross_model_extractor.models import Status
from cross_model_extractor.providers import PROMPT, ProviderError, ScriptedProvider
from cross_model_extractor.reconciler import reconcile
from cross_model_extractor.verifier import index_source


def adjudicate(example, *answers):
    calls = []

    def provider(role, answer):
        def extract(dump, catalog, prompt):
            calls.append((role, dump, catalog, prompt))
            if isinstance(answer, ProviderError):
                raise answer
            return answer

        return ScriptedProvider(role, extract)

    dump = make_sheet_dump(example.sheets)
    decision, runs = reconcile(
        dump,
        example.catalog,
        index_source(example.sheets, example.catalog),
        *(provider(role, answer) for role, answer in zip(("A", "B", "C"), answers, strict=True)),
    )
    return decision, runs, calls


def test_initial_consensus_at_threshold_ignores_row_order_and_code_case(example):
    answer = replace(example.answer, confidence=85)
    (formula,) = answer.formulas
    reordered = replace(
        formula,
        parent_code="f-101",
        components=tuple(
            replace(item, code=f" {item.code.lower()} ") for item in reversed(formula.components)
        ),
    )
    decision, runs, calls = adjudicate(
        example, answer, replace(answer, formulas=(reordered,)), None
    )
    assert decision.status == Status.AUTO_PASS
    assert decision.selected_role == "A"
    assert [run.role for run in runs] == ["A", "B"]
    assert calls[0][1:] == calls[1][1:]


def test_missing_row_recheck_sees_exact_original_inputs(example):
    (formula,) = example.answer.formulas
    missing = replace(
        example.answer,
        model="a-only-id",
        formulas=(replace(formula, components=formula.components[1:]),),
    )
    complete = replace(example.answer, model="b-only-id")
    decision, runs, calls = adjudicate(example, missing, complete, example.answer)
    assert decision.status == Status.AUTO_PASS_AFTER_RECHECK
    assert decision.selected_role == "C"
    assert decision.reasons == ("MODEL_DISAGREEMENT", "MISSING_SOURCE_ROWS", "RECHECK_CONSENSUS")
    assert [run.role for run in runs] == ["A", "B", "C"]
    assert all(
        call[1:] == (make_sheet_dump(example.sheets), example.catalog, PROMPT) for call in calls
    )
    assert not any(marker in calls[2][1] + calls[2][3] for marker in ("a-only-id", "b-only-id"))


def test_low_confidence_triggers_recheck_even_with_agreement(example):
    decision, _, calls = adjudicate(
        example, replace(example.answer, confidence=84), example.answer, example.answer
    )
    assert decision.status == Status.AUTO_PASS_AFTER_RECHECK
    assert decision.reasons == ("LOW_CONFIDENCE", "RECHECK_CONSENSUS")
    assert len(calls) == 3


def test_recheck_alone_cannot_release_a_formula_omitted_by_both(example):
    empty = replace(example.answer, formulas=())
    decision, runs, _ = adjudicate(example, empty, empty, example.answer)
    assert decision.status == Status.NEEDS_REVIEW
    assert decision.reasons == ("MISSING_SOURCE_ROWS", "RECHECK_NO_CONSENSUS")
    assert not decision.formulas and runs[2].checks.passed


def test_low_confidence_recheck_cannot_release(example):
    weak = replace(example.answer, confidence=80)
    decision, _, _ = adjudicate(example, weak, example.answer, weak)
    assert decision.status == Status.NEEDS_REVIEW
    assert decision.reasons[-1] == "RECHECK_NO_CONSENSUS"


@pytest.mark.parametrize("change", [{"parts": 90}, {"code": "I-999"}])
def test_hard_failures_skip_c_even_if_other_model_is_low_confidence(example, change):
    (formula,) = example.answer.formulas
    first, *rest = formula.components
    bad = replace(
        example.answer, formulas=(replace(formula, components=(replace(first, **change), *rest)),)
    )
    decision, _, calls = adjudicate(example, bad, replace(example.answer, confidence=30), None)
    assert decision.status == Status.NEEDS_REVIEW
    assert decision.reasons == ("MODEL_HARD_FAILURE",)
    assert [call[0] for call in calls] == ["A", "B"]


def test_hard_failure_in_recheck_blocks_release(example):
    (formula,) = example.answer.formulas
    bad = replace(example.answer, formulas=(replace(formula, parent_code="F-104"),))
    decision, _, _ = adjudicate(
        example, replace(example.answer, confidence=25), example.answer, bad
    )
    assert decision.status == Status.NEEDS_REVIEW
    assert decision.reasons == ("LOW_CONFIDENCE", "RECHECK_HARD_FAILURE")


def test_permanent_error_is_not_retried_and_skips_c(example):
    decision, runs, calls = adjudicate(example, ProviderError("Unavailable"), example.answer, None)
    assert decision.status == Status.MODEL_INCOMPLETE
    assert decision.reasons == ("INITIAL_MODEL_FAILED",)
    assert [call[0] for call in calls] == ["A", "B"]
    assert runs[0].attempts[0].outcome == "error"


def test_transient_recheck_failure_stops_after_one_retry(example):
    decision, runs, calls = adjudicate(
        example,
        replace(example.answer, confidence=25),
        example.answer,
        ProviderError("Try later", transient=True),
    )
    assert decision.status == Status.MODEL_INCOMPLETE
    assert decision.reasons == ("LOW_CONFIDENCE", "RECHECK_MODEL_FAILED")
    assert [call[0] for call in calls] == ["A", "B", "C", "C"]
    assert [attempt.outcome for attempt in runs[2].attempts] == ["transient_error"] * 2
