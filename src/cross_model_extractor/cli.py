"""Command-line entry points for the online batch and offline sample."""

import argparse
import csv
from pathlib import Path

from .loader import SUPPORTED_SUFFIXES, load_catalog
from .models import ModelRole, Status
from .pipeline import BatchRunner, TokenPrice
from .providers import OpenAICompatibleProvider
from .reconciler import DEFAULT_CONFIDENCE
from .sample import run_sample
from .verifier import DEFAULT_TOLERANCE


def _paths(inputs: list[Path], catalog: Path) -> list[Path]:
    paths = []
    for item in inputs:
        if not item.exists():
            raise ValueError(f"Input does not exist: {item.name}")
        if item.is_dir():
            paths.extend(
                sorted(
                    path
                    for path in item.iterdir()
                    if path.is_file() and path.suffix.lower() in SUPPORTED_SUFFIXES
                )
            )
        else:
            paths.append(item)
    return list(dict.fromkeys(path.resolve() for path in paths if path.resolve() != catalog))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="cross-model-extractor", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    sample = commands.add_parser("run-sample", help="Run the fictional offline batch.")
    sample.add_argument("--data-dir", type=Path, default=Path("examples/sample_data"))
    sample.add_argument("--output", type=Path, default=Path("examples/output/report.json"))

    online = commands.add_parser("run", help="Extract CSV or XLSX files with configured models.")
    online.add_argument("inputs", type=Path, nargs="+", help="Source files or directories.")
    online.add_argument("--catalog", type=Path, required=True)
    online.add_argument("--output", type=Path, default=Path("output/report.json"))
    online.add_argument("--threshold", type=float, default=DEFAULT_CONFIDENCE)
    online.add_argument("--tolerance", type=float, default=DEFAULT_TOLERANCE)
    online.add_argument("--force", action="store_true", help="Process completed files again.")
    roles: tuple[ModelRole, ...] = ("A", "B", "C")
    for role in roles:
        online.add_argument(f"--model-{role.lower()}", required=True)
        online.add_argument(
            f"--price-{role.lower()}",
            nargs=2,
            type=float,
            metavar=("INPUT", "OUTPUT"),
            help="Estimated USD per million input and output tokens.",
        )

    args = parser.parse_args(argv)
    try:
        if args.command == "run-sample":
            report = run_sample(args.data_dir, args.output)
        else:
            catalog = args.catalog.resolve()
            if args.output.resolve() == catalog:
                raise ValueError("The report path must differ from the catalog.")
            models = [
                OpenAICompatibleProvider(getattr(args, f"model_{role.lower()}")) for role in roles
            ]
            prices = {
                role: TokenPrice(*price)
                for role in roles
                if (price := getattr(args, f"price_{role.lower()}")) is not None
            }
            runner = BatchRunner(
                load_catalog(catalog),
                *models,
                threshold=args.threshold,
                tolerance=args.tolerance,
                prices=prices,
            )
            report = runner.run_batch(_paths(args.inputs, catalog), args.output, force=args.force)
    except (OSError, ValueError, csv.Error) as error:
        parser.exit(2, f"{parser.prog}: {error}\n")

    summary = report["summary"]
    print(f"Wrote {args.output} for {summary['total_files']} source files.")
    for status, count in summary["status_counts"].items():
        print(f"  {status}: {count}")
    if report["injected_errors"]:
        passed = sum(case["passed"] for case in report["injected_errors"])
        print(f"  Injected errors: {passed}/{len(report['injected_errors'])} passed")
    return int(
        bool(summary["status_counts"][Status.MODEL_INCOMPLETE])
        or not all(case["passed"] for case in report["injected_errors"])
    )


if __name__ == "__main__":
    raise SystemExit(main())
