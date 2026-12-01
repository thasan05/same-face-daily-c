"""Format-independent records produced by every export adapter."""
from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field


class ExportFormatError(Exception):
    """The export does not look like anything we know. The import must stop, not guess."""


@dataclass(slots=True)
class SourceRecord:
    """One photograph as observed in one export."""

    media_key: str                      # Instagram media file stem, e.g. "17871978600658537"
    media_path: str                     # path inside the export, relative to the account root
    caption: str | None                 # verbatim
    published_at: dt.datetime | None    # aware, UTC
    published_text: str | None          # exactly as rendered in the export
    record_index: int                   # position in the source listing (diagnostic only)
    carousel_index: int = 0
    carousel_size: int = 1
    media_kind: str = "image"           # image | video | other
    created_at: dt.datetime | None = None
    updated_at: dt.datetime | None = None
    safe_metadata: dict[str, str] = field(default_factory=dict)


@dataclass(slots=True)
class ExportManifest:
    adapter: str                        # instagram-html | instagram-json
    adapter_version: int
    account: str | None
    account_dir: str                    # directory inside the archive holding the account export
    generated_at: dt.datetime | None
    coverage_from: dt.datetime | None
    coverage_to: dt.datetime | None
    display_utc_offset_minutes: int | None
    offset_evidence: list[str]
    records: list[SourceRecord]
    media_files: list[str]              # every media file present
    unreferenced_media: dict[str, str]  # path -> where else it is referenced ("profile_photos", ...)
    notes: list[str] = field(default_factory=list)

    @property
    def is_full_history(self) -> bool | None:
        if self.coverage_from is None:
            return None
        return self.coverage_from.year <= 2010
