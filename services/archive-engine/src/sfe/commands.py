"""Database-backed commands. Registered lazily so `sfe inspect` works without a database."""
from __future__ import annotations

import argparse


def register(sub: argparse._SubParsersAction) -> None:  # filled in by later milestones
    return None
