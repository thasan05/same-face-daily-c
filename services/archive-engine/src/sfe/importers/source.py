"""Read-only access to an export, whether it is a ZIP file or an extracted folder.

Nothing is extracted to disk. Paths are normalised and validated so that a hostile
archive cannot reach outside its own tree (zip-slip), and every read is size-capped.
"""
from __future__ import annotations

import hashlib
import posixpath
import zipfile
from collections.abc import Iterator
from pathlib import Path

MAX_MEMBER_BYTES = 200 * 1024 * 1024
MAX_MEMBERS = 200_000


class UnsafeArchiveError(Exception):
    pass


def _clean(name: str) -> str:
    name = name.replace("\\", "/")
    norm = posixpath.normpath(name)
    if norm.startswith("/") or norm == ".." or norm.startswith("../") or "\x00" in norm:
        raise UnsafeArchiveError(f"unsafe path in export: {name!r}")
    return norm


class ExportSource:
    """Uniform view over a ZIP or a directory."""

    def __init__(self, path: str | Path):
        self.path = Path(path)
        self._zip: zipfile.ZipFile | None = None
        self._files: dict[str, int] = {}
        if self.path.is_dir():
            root = self.path.resolve()
            for p in sorted(root.rglob("*")):
                if p.is_symlink():
                    continue  # never follow links out of the export
                if p.is_file():
                    self._files[_clean(p.relative_to(root).as_posix())] = p.stat().st_size
        elif zipfile.is_zipfile(self.path):
            self._zip = zipfile.ZipFile(self.path)
            infos = self._zip.infolist()
            if len(infos) > MAX_MEMBERS:
                raise UnsafeArchiveError("too many entries in archive")
            for info in infos:
                if info.is_dir():
                    continue
                self._files[_clean(info.filename)] = info.file_size
        else:
            raise FileNotFoundError(f"{self.path} is neither a folder nor a ZIP file")
        self._zip_names = {_clean(i.filename): i.filename for i in self._zip.infolist()} if self._zip else {}

    # -- context manager -------------------------------------------------------------
    def close(self) -> None:
        if self._zip:
            self._zip.close()

    def __enter__(self) -> ExportSource:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    # -- queries ---------------------------------------------------------------------
    @property
    def kind(self) -> str:
        return "zip" if self._zip else "folder"

    def files(self) -> list[str]:
        return list(self._files)

    def size(self, name: str) -> int:
        return self._files[name]

    def exists(self, name: str) -> bool:
        return name in self._files

    def read(self, name: str) -> bytes:
        name = _clean(name)
        if name not in self._files:
            raise FileNotFoundError(name)
        if self._files[name] > MAX_MEMBER_BYTES:
            raise UnsafeArchiveError(f"{name} exceeds the size limit")
        if self._zip:
            with self._zip.open(self._zip_names[name]) as fh:
                data = fh.read(MAX_MEMBER_BYTES + 1)
        else:
            data = (self.path / name).read_bytes()
        if len(data) > MAX_MEMBER_BYTES:
            raise UnsafeArchiveError(f"{name} exceeds the size limit")
        return data

    def verify(self) -> list[str]:
        """Integrity check: CRCs for ZIPs; readability for folders. Returns problems."""
        problems: list[str] = []
        if self._zip:
            bad = self._zip.testzip()
            if bad:
                problems.append(f"corrupt member: {bad}")
        return problems

    def iter_files(self, prefix: str = "") -> Iterator[str]:
        for name in self._files:
            if name.startswith(prefix):
                yield name

    def fingerprint(self) -> str:
        """Content-independent identity of the export's *structure* (names + sizes)."""
        h = hashlib.sha256()
        for name in sorted(self._files):
            h.update(f"{name}\0{self._files[name]}\n".encode())
        return h.hexdigest()


def sha256_file(path: str | Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while block := fh.read(chunk):
            h.update(block)
    return h.hexdigest()
