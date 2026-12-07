"""Run the offline example using the installed package."""

import sys

from cross_model_extractor.cli import main

if __name__ == "__main__":
    raise SystemExit(main(["run-sample", *sys.argv[1:]]))
