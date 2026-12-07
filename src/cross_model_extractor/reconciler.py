"""Run independent models and decide whether the batch can accept their extraction."""

from dataclasses import dataclass
from typing import Literal

from .models import (
    CatalogItem,
    ModelRole,
    ModelRunOutput,
    ReconciliationDecision,
    SourceCheckResult,
    Status,
    TokenUsage,
)
from .providers import PROMPT, ExtractorProvider, ProviderError
from .verifier import SourceIndex, normalize_code, verify

DEFAULT_CONFIDENCE = 85


@dataclass(frozen=True)
class ModelAttempt:
    outcome: Literal["ok", "transient_error", "error"]
    error: str | None
    usage: TokenUsage | None


@dataclass(frozen=True)
class ModelRun:
    role: ModelRole
    model: str
    attempts: tuple[ModelAttempt, ...]
    output: ModelRunOutput | None
    checks: SourceCheckResult | None


def _run_model(
    role: ModelRole,
    provider: ExtractorProvider,
    sheet_dump: str,
    catalog: tuple[CatalogItem, ...],
    source: SourceIndex,
) -> ModelRun:
    attempts = []
    model = getattr(provider, "model", type(provider).__name__)
    for number in range(2):
        try:
            output = provider.extract(sheet_dump, catalog, PROMPT)
        except ProviderError as error:
            attempts.append(
                ModelAttempt(
                    "transient_error" if error.transient else "error", str(error), error.usage
                )
            )
            if error.transient and number == 0:
                continue
            return ModelRun(role, model, tuple(attempts), None, None)
        else:
            attempts.append(ModelAttempt("ok", None, output.usage))
            return ModelRun(role, output.model, tuple(attempts), output, verify(source, output))
    raise AssertionError("The retry loop must finish with a model run.")


FormulaSignature = tuple[str, str, str, tuple[tuple[int, str, float], ...]]


def _signature(output: ModelRunOutput) -> tuple[FormulaSignature, ...]:
    return tuple(
        sorted(
            (
                formula.sheet,
                formula.parent_cell,
                normalize_code(formula.parent_code),
                tuple(
                    sorted(
                        (row.row, normalize_code(row.code), row.parts) for row in formula.components
                    )
                ),
            )
            for formula in output.formulas
        )
    )


def reconcile(
    sheet_dump: str,
    catalog: tuple[CatalogItem, ...],
    source: SourceIndex,
    model_a: ExtractorProvider,
    model_b: ExtractorProvider,
    model_c: ExtractorProvider,
    *,
    threshold: float = DEFAULT_CONFIDENCE,
) -> tuple[ReconciliationDecision, tuple[ModelRun, ...]]:
    if not 0 <= threshold <= 100:
        raise ValueError("Confidence threshold must be between 0 and 100.")
    if source.failures:
        return ReconciliationDecision(Status.NEEDS_REVIEW, ("SOURCE_HARD_FAILURE",)), ()

    first = _run_model("A", model_a, sheet_dump, catalog, source)
    second = _run_model("B", model_b, sheet_dump, catalog, source)
    initial = (first, second)
    if any(run.checks and run.checks.hard_failures for run in initial):
        return ReconciliationDecision(Status.NEEDS_REVIEW, ("MODEL_HARD_FAILURE",)), initial
    if first.output is None or second.output is None:
        return ReconciliationDecision(Status.MODEL_INCOMPLETE, ("INITIAL_MODEL_FAILED",)), initial

    reasons = []
    if _signature(first.output) != _signature(second.output):
        reasons.append("MODEL_DISAGREEMENT")
    if min(first.output.confidence, second.output.confidence) < threshold:
        reasons.append("LOW_CONFIDENCE")
    if any(run.checks and run.checks.missing_rows for run in initial):
        reasons.append("MISSING_SOURCE_ROWS")
    if not reasons:
        return ReconciliationDecision(
            Status.AUTO_PASS, ("INITIAL_CONSENSUS",), "A", first.output.formulas
        ), initial

    recheck = _run_model("C", model_c, sheet_dump, catalog, source)
    runs = (*initial, recheck)
    if recheck.output is None or recheck.checks is None:
        return ReconciliationDecision(
            Status.MODEL_INCOMPLETE, (*reasons, "RECHECK_MODEL_FAILED")
        ), runs
    if recheck.checks.hard_failures:
        return ReconciliationDecision(Status.NEEDS_REVIEW, (*reasons, "RECHECK_HARD_FAILURE")), runs
    if (
        recheck.checks.passed
        and recheck.output.confidence >= threshold
        and any(
            run.output is not None
            and run.checks is not None
            and run.checks.passed
            and _signature(run.output) == _signature(recheck.output)
            for run in initial
        )
    ):
        return ReconciliationDecision(
            Status.AUTO_PASS_AFTER_RECHECK,
            (*reasons, "RECHECK_CONSENSUS"),
            "C",
            recheck.output.formulas,
        ), runs
    return ReconciliationDecision(Status.NEEDS_REVIEW, (*reasons, "RECHECK_NO_CONSENSUS")), runs
