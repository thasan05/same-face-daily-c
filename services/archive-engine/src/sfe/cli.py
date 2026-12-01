"""Command-line entry point: `sfe <command>`.

Routine operation is driven by systemd timers; the owner never needs to run these by hand.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from zoneinfo import ZoneInfo

from . import __version__
from .logging import configure_logging


def _cmd_inspect(args: argparse.Namespace) -> int:
    from .importers import build_plan, summarize
    from .reports.inspection import render_markdown

    plan = build_plan(args.path, dt.date.fromisoformat(args.start_date), ZoneInfo(args.timezone),
                      read_images=not args.fast, similar_threshold=args.similar_threshold)
    if args.json:
        print(json.dumps(summarize(plan), indent=2, default=str, ensure_ascii=False))
    else:
        print(render_markdown(plan))
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="sfe", description="SAME.FACE.EVERYDAY archive engine")
    p.add_argument("--version", action="version", version=f"sfe {__version__}")
    p.add_argument("-v", "--verbose", action="store_true")
    sub = p.add_subparsers(dest="command", required=True)

    s = sub.add_parser("inspect", help="Inspect an export (ZIP or folder) without importing it")
    s.add_argument("path")
    s.add_argument("--start-date", default="2026-01-01")
    s.add_argument("--timezone", default="Asia/Dhaka")
    s.add_argument("--json", action="store_true", help="machine-readable output")
    s.add_argument("--fast", action="store_true", help="skip reading image bytes")
    s.add_argument("--similar-threshold", type=int, default=0)
    s.set_defaults(func=_cmd_inspect)

    from .commands import register  # noqa: PLC0415  (database-backed commands)
    register(sub)
    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    configure_logging(verbose=args.verbose)
    return int(args.func(args) or 0)


if __name__ == "__main__":
    sys.exit(main())
