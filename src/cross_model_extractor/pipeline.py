"""Run batches, resume completed documents, and write the report atomically."""

import csv
import hashlib
import json
import math
import tempfile
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any, cast
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from openpyxl.utils.exceptions import InvalidFileException

from .loader import SUPPORTED_SUFFIXES, json_value, load_sheets, make_sheet_dump
from .models import (
    BatchReport,
    BatchSummary,
    CatalogItem,
    DocumentReport,
    InjectedErrorReport,
    Ledger,
    ModelRole,
    ReconciliationDecision,
    SourceCheckIssue,
    Status,
)
from .providers import PROMPT, ExtractorProvider
from .reconciler import DEFAULT_CONFIDENCE, ModelRun, reconcile
from .verifier import DEFAULT_TOLERANCE, index_source

SCHEMA_VERSION = 1
CHECKPOINT_VERSION = 1


@dataclass(frozen=True)
class TokenPrice:
    """Estimated USD per million input and output tokens."""

    input_per_million: float
    output_per_million: float

    def __post_init__(self) -> None:
        for value in (self.input_per_million, self.output_per_million):
            if not math.isfinite(value) or value < 0:
                raise ValueError("Token prices must be finite and nonnegative.")


class BatchRunner:
    def __init__(
        self,
        catalog: tuple[CatalogItem, ...],
        model_a: ExtractorProvider,
        model_b: ExtractorProvider,
        model_c: ExtractorProvider,
        *,
        threshold: float = DEFAULT_CONFIDENCE,
        tolerance: float = DEFAULT_TOLERANCE,
        prices: Mapping[ModelRole, TokenPrice] | None = None,
    ) -> None:
        if not 0 <= threshold <= 100:
            raise ValueError("Confidence threshold must be between 0 and 100.")
        if not math.isfinite(tolerance) or tolerance < 0:
            raise ValueError("Sum tolerance must be finite and nonnegative.")
        self.catalog = catalog
        self.providers = (model_a, model_b, model_c)
        self.threshold = threshold
        self.tolerance = tolerance
        self.prices = dict(prices or {})

    def run_document(self, path: Path) -> DocumentReport:
        try:
            sheets = load_sheets(path)
        except (
            OSError,
            ValueError,
            KeyError,
            csv.Error,
            InvalidFileException,
            BadZipFile,
            ParseError,
        ):
            return DocumentReport(
                file=path.name,
                sheets=[],
                runs=[],
                checkpoint_hit=False,
                ledger=_ledger([]),
                source_failures=[
                    asdict(
                        SourceCheckIssue(
                            "SOURCE_READ_ERROR", "The source file could not be read as CSV or XLSX."
                        )
                    )
                ],
                decision=asdict(
                    ReconciliationDecision(Status.NEEDS_REVIEW, ("SOURCE_READ_ERROR",))
                ),
            )
        source = index_source(sheets, self.catalog, self.tolerance)
        dump = "" if source.failures else make_sheet_dump(sheets)
        decision, runs = reconcile(
            dump, self.catalog, source, *self.providers, threshold=self.threshold
        )
        run_reports = [self._run_report(run) for run in runs]
        return DocumentReport(
            file=path.name,
            sheets=[asdict(sheet) for sheet in sheets],
            source_failures=[asdict(issue) for issue in source.failures],
            runs=run_reports,
            decision=asdict(decision),
            checkpoint_hit=False,
            ledger=_ledger([attempt for run in run_reports for attempt in run["attempts"]]),
        )

    def _run_report(self, run: ModelRun) -> dict:
        report = asdict(run)
        price = self.prices.get(run.role)
        for attempt in report["attempts"]:
            usage = attempt["usage"]
            amount = None
            if price is not None and usage is not None:
                amount = float(
                    (
                        usage["input_tokens"] * Decimal(str(price.input_per_million))
                        + usage["output_tokens"] * Decimal(str(price.output_per_million))
                    )
                    / 1_000_000
                )
            attempt["estimated_cost_usd"] = amount
        if run.checks is not None:
            report["checks"]["passed"] = run.checks.passed
        return report

    def run_batch(
        self,
        paths: Sequence[Path],
        output: Path,
        *,
        force: bool = False,
        checkpoints: bool = True,
        checkpoint_key: str = "",
        injected_errors: Sequence[InjectedErrorReport] = (),
    ) -> BatchReport:
        if not paths or any(path.suffix.lower() not in SUPPORTED_SUFFIXES for path in paths):
            raise ValueError("Provide at least one CSV or XLSX source file.")
        if len({path.name for path in paths}) != len(paths):
            raise ValueError("Use distinct source filenames within a batch.")
        if any(path.resolve() == output.resolve() for path in paths):
            raise ValueError("The report path must differ from the source files.")
        folder = output.parent / f".{output.stem}-checkpoints"
        configuration = self._configuration_fingerprint(checkpoint_key) if checkpoints else b""
        documents = []
        for path in paths:
            state_path = None
            fingerprint = None
            if checkpoints:
                state_path = folder / (hashlib.sha256(path.name.encode()).hexdigest() + ".json")
                fingerprint = _source_fingerprint(path, configuration)
                if fingerprint is not None and not force:
                    cached = _load_checkpoint(state_path, fingerprint)
                    if cached is not None:
                        documents.append(cached)
                        continue
            document = self.run_document(path)
            if (
                state_path is not None
                and fingerprint is not None
                and document["decision"]["status"] != Status.MODEL_INCOMPLETE
                and document["decision"]["reasons"] != ("SOURCE_READ_ERROR",)
                and fingerprint == _source_fingerprint(path, configuration)
            ):
                _write_json(state_path, {"fingerprint": fingerprint, "document": document})
            elif state_path is not None:
                state_path.unlink(missing_ok=True)
            documents.append(document)

        fresh = [document for document in documents if not document["checkpoint_hit"]]
        summary = BatchSummary(
            total_files=len(documents),
            processed_files=len(fresh),
            checkpoint_hits=len(documents) - len(fresh),
            status_counts={
                status.value: sum(
                    document["decision"]["status"] == status for document in documents
                )
                for status in Status
            },
            ledger=_combine_ledgers([document["ledger"] for document in documents]),
            current_run_ledger=_combine_ledgers([document["ledger"] for document in fresh]),
        )
        report = BatchReport(
            schema_version=SCHEMA_VERSION,
            summary=summary,
            documents=documents,
            injected_errors=list(injected_errors),
        )
        write_report(output, report)
        return report

    def _configuration_fingerprint(self, key: str) -> bytes:
        return json.dumps(
            {
                "checkpoint_version": CHECKPOINT_VERSION,
                "schema_version": SCHEMA_VERSION,
                "catalog": [asdict(item) for item in self.catalog],
                "providers": [
                    getattr(
                        provider, "cache_key", (type(provider).__module__, type(provider).__name__)
                    )
                    for provider in self.providers
                ],
                "threshold": self.threshold,
                "tolerance": self.tolerance,
                "prices": {role: asdict(price) for role, price in self.prices.items()},
                "prompt": PROMPT,
                "key": key,
            },
            sort_keys=True,
        ).encode()


def _ledger(attempts: list[dict]) -> Ledger:
    priced = [
        item["estimated_cost_usd"] for item in attempts if item["estimated_cost_usd"] is not None
    ]
    usage = [item["usage"] for item in attempts if item["usage"] is not None]
    return Ledger(
        attempts=len(attempts),
        input_tokens=sum(item["input_tokens"] for item in usage),
        output_tokens=sum(item["output_tokens"] for item in usage),
        estimated_cost_usd=math.fsum(priced),
        unpriced_attempts=len(attempts) - len(priced),
    )


def _combine_ledgers(ledgers: list[Ledger]) -> Ledger:
    return Ledger(
        attempts=sum(item["attempts"] for item in ledgers),
        input_tokens=sum(item["input_tokens"] for item in ledgers),
        output_tokens=sum(item["output_tokens"] for item in ledgers),
        estimated_cost_usd=math.fsum(item["estimated_cost_usd"] for item in ledgers),
        unpriced_attempts=sum(item["unpriced_attempts"] for item in ledgers),
    )


def _source_fingerprint(path: Path, configuration: bytes) -> str | None:
    try:
        with path.open("rb") as stream:
            file_hash = hashlib.file_digest(stream, "sha256").digest()
    except OSError:
        return None
    return hashlib.sha256(file_hash + configuration).hexdigest()


def _load_checkpoint(path: Path, fingerprint: str) -> DocumentReport | None:
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
        if saved["fingerprint"] != fingerprint:
            return None
        document = cast(DocumentReport, saved["document"])
        if set(document) != DocumentReport.__required_keys__:
            return None
        if (
            document["decision"]["status"]
            not in (Status.AUTO_PASS, Status.AUTO_PASS_AFTER_RECHECK, Status.NEEDS_REVIEW)
            or set(document["ledger"]) != Ledger.__required_keys__
        ):
            return None
    except (OSError, ValueError, KeyError, TypeError):
        return None
    document["checkpoint_hit"] = True
    return document


def write_report(path: Path, report: BatchReport) -> None:
    _write_json(path, report)


def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=path.parent, delete=False
    ) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(
                payload, stream, indent=2, ensure_ascii=False, allow_nan=False, default=json_value
            )
            stream.write("\n")
            stream.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
