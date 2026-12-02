"""Google Drive collector: finds new Instagram exports and imports them. Never deletes anything.

Authentication (read-only scope `drive.readonly`):
  * service_account (recommended): share the export folder with the service account's e-mail
    (Viewer). Nothing expires; no consent screen.
  * oauth_user: an "authorized user" JSON with a refresh token. The Google Cloud OAuth app must
    be *In production* (Testing-mode refresh tokens expire after 7 days).

Detection: ZIP files anywhere under the configured folder (up to 3 levels deep), and extracted
export folders (a folder containing your_instagram_activity/). A candidate is imported only when
its size/checksum/modified time are unchanged for two consecutive polls and it is at least
SETTLE_MINUTES old, so a transfer Meta is still writing is never picked up half-finished.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import logging
import shutil
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path

import psycopg

log = logging.getLogger(__name__)

FOLDER_MIME = "application/vnd.google-apps.folder"
ZIP_MIMES = {"application/zip", "application/x-zip-compressed", "application/x-zip"}
SETTLE_MINUTES = 30
MAX_DEPTH = 3


@dataclass(frozen=True)
class DriveFile:
    id: str
    name: str
    mime_type: str
    size: int | None
    md5: str | None
    modified_time: dt.datetime | None

    @property
    def is_folder(self) -> bool:
        return self.mime_type == FOLDER_MIME

    @property
    def is_zip(self) -> bool:
        return self.mime_type in ZIP_MIMES or self.name.lower().endswith(".zip")

    @property
    def version(self) -> str:
        return f"{self.size}:{self.md5}:{self.modified_time.isoformat() if self.modified_time else ''}"


class DriveClient(ABC):
    @abstractmethod
    def get(self, file_id: str) -> DriveFile: ...

    @abstractmethod
    def children(self, folder_id: str) -> list[DriveFile]: ...

    @abstractmethod
    def download(self, file_id: str, dest: Path) -> None: ...

    def folders(self, parent: str = "root") -> list[DriveFile]:
        return [f for f in self.children(parent) if f.is_folder]


def _parse_time(s: str | None) -> dt.datetime | None:
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")) if s else None


class GoogleDriveClient(DriveClient):  # pragma: no cover - needs real Google credentials
    SCOPES = ["https://www.googleapis.com/auth/drive.readonly"]
    FIELDS = "id, name, mimeType, size, md5Checksum, modifiedTime"

    def __init__(self, credentials_file: str | None, mode: str = "auto"):
        """Credentials: a service-account key, an authorized-user file, or a workload-identity
        ("external_account") file such as the one GitHub Actions' google-github-actions/auth writes.
        Without a file, Application Default Credentials are used."""
        import google.auth
        from googleapiclient.discovery import build

        if mode == "oauth_user" and credentials_file:
            from google.oauth2.credentials import Credentials
            creds = Credentials.from_authorized_user_file(credentials_file, scopes=self.SCOPES)
        elif credentials_file:
            creds, _ = google.auth.load_credentials_from_file(credentials_file, scopes=self.SCOPES)
        else:
            creds, _ = google.auth.default(scopes=self.SCOPES)
        self.svc = build("drive", "v3", credentials=creds, cache_discovery=False)

    def _to(self, f: dict) -> DriveFile:
        return DriveFile(f["id"], f["name"], f["mimeType"], int(f["size"]) if f.get("size") else None,
                         f.get("md5Checksum"), _parse_time(f.get("modifiedTime")))

    def whoami(self) -> str:
        """Cheapest authenticated Drive call: proves the credentials and the Drive API work."""
        return self.svc.about().get(fields="user(emailAddress)").execute()["user"]["emailAddress"]

    def get(self, file_id):
        return self._to(self.svc.files().get(fileId=file_id, fields=self.FIELDS, supportsAllDrives=True).execute())

    def children(self, folder_id):
        out, token = [], None
        q = f"'{folder_id}' in parents and trashed = false" if folder_id != "root" else \
            "'root' in parents and trashed = false or sharedWithMe = true and trashed = false"
        while True:
            resp = self.svc.files().list(q=q, fields=f"nextPageToken, files({self.FIELDS})", pageSize=1000,
                                         pageToken=token, supportsAllDrives=True,
                                         includeItemsFromAllDrives=True).execute()
            out += [self._to(f) for f in resp.get("files", [])]
            token = resp.get("nextPageToken")
            if not token:
                return out

    def download(self, file_id, dest):
        from googleapiclient.http import MediaIoBaseDownload

        dest.parent.mkdir(parents=True, exist_ok=True)
        req = self.svc.files().get_media(fileId=file_id, supportsAllDrives=True)
        with open(dest, "wb") as fh:
            dl = MediaIoBaseDownload(fh, req, chunksize=16 * 1024 * 1024)
            done = False
            while not done:
                _, done = dl.next_chunk(num_retries=5)


@dataclass
class Candidate:
    file: DriveFile
    kind: str  # zip | folder
    path: str  # human-readable location inside the watched folder


def _md5(path: Path) -> str:
    h = hashlib.md5(usedforsecurity=False)
    with open(path, "rb") as fh:
        while b := fh.read(1 << 20):
            h.update(b)
    return h.hexdigest()


def find_candidates(client: DriveClient, folder_id: str) -> list[Candidate]:
    out: list[Candidate] = []

    def walk(fid: str, prefix: str, depth: int):
        kids = client.children(fid)
        names = {k.name for k in kids}
        if "your_instagram_activity" in names and depth > 0:
            return  # handled by the parent as an extracted export folder
        for k in kids:
            loc = f"{prefix}/{k.name}"
            if k.is_zip:
                out.append(Candidate(k, "zip", loc))
            elif k.is_folder and depth < MAX_DEPTH:
                if _looks_like_export_folder(client, k):
                    out.append(Candidate(k, "folder", loc))
                else:
                    walk(k.id, loc, depth + 1)

    walk(folder_id, "", 0)
    return out


def _looks_like_export_folder(client: DriveClient, folder: DriveFile, depth: int = 0) -> bool:
    if depth > 2:
        return False
    kids = client.children(folder.id)
    if any(k.name == "your_instagram_activity" and k.is_folder for k in kids):
        return True
    return any(k.is_folder and k.name.startswith("instagram-") and _looks_like_export_folder(client, k, depth + 1)
               for k in kids)


def folder_version(client: DriveClient, folder: DriveFile) -> tuple[str, int]:
    """Stable signature of a Drive folder tree (names, sizes, checksums)."""
    h = hashlib.sha256()
    count = 0

    def walk(fid: str, prefix: str):
        nonlocal count
        for k in sorted(client.children(fid), key=lambda x: x.name):
            if k.is_folder:
                walk(k.id, f"{prefix}{k.name}/")
            else:
                count += 1
                h.update(f"{prefix}{k.name}\0{k.size}\0{k.md5}\n".encode())
    walk(folder.id, "")
    return h.hexdigest(), count


def download_folder(client: DriveClient, folder: DriveFile, dest: Path) -> None:
    def walk(fid: str, base: Path):
        for k in client.children(fid):
            if "/" in k.name or k.name in ("..", "."):
                raise ValueError(f"unsafe Drive file name {k.name!r}")
            if k.is_folder:
                walk(k.id, base / k.name)
            else:
                target = base / k.name
                client.download(k.id, target)
                if k.md5 and _md5(target) != k.md5:
                    raise OSError(f"checksum mismatch for {k.name}")
    walk(folder.id, dest / folder.name)


MAX_ATTEMPTS = 5


def poll(conn: psycopg.Connection, client: DriveClient, folder_id: str, now: dt.datetime | None = None) -> list[dict]:
    """Record what is in the folder and return candidates that are ready to import."""
    now = now or dt.datetime.now(dt.UTC)
    ready = []
    for c in find_candidates(client, folder_id):
        f = c.file
        version = folder_version(client, f)[0] if c.kind == "folder" else f.version
        with conn.transaction():
            row = conn.execute("select * from archive.collector_files where drive_file_id = %s for update",
                               (f.id,)).fetchone()
            if row is None:
                conn.execute("""insert into archive.collector_files (drive_file_id, name, mime_type, size_bytes, md5,
                                modified_time, kind, path, version) values (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                             (f.id, f.name, f.mime_type, f.size, f.md5, f.modified_time, c.kind, c.path, version))
                continue
            if row["status"] == "ignored" or (row["status"] == "imported" and row["version"] == version):
                continue
            if row["status"] == "imported":
                # The same Drive item changed after import: treat it as new content.
                conn.execute("""update archive.collector_files set status = 'seen', stable_polls = 0, attempts = 0,
                                version = %s, last_seen_at = now() where drive_file_id = %s""", (version, f.id))
                continue
            stable = row["stable_polls"] + 1 if row["version"] == version else 0
            conn.execute("""update archive.collector_files set stable_polls = %s, last_seen_at = now(), name = %s,
                            size_bytes = %s, md5 = %s, modified_time = %s, version = %s, path = %s
                            where drive_file_id = %s""",
                         (stable, f.name, f.size, f.md5, f.modified_time, version, c.path, f.id))
            settled = f.modified_time is None or (now - f.modified_time) >= dt.timedelta(minutes=SETTLE_MINUTES)
            if stable >= 1 and settled and row["status"] in ("seen", "failed", "queued") \
                    and row["attempts"] < MAX_ATTEMPTS:
                ready.append({"file": f, "kind": c.kind, "path": c.path})
    return ready


def collect(conn: psycopg.Connection, storage, client: DriveClient, folder_id: str, staging: Path,
            now: dt.datetime | None = None) -> list[dict]:
    """Poll, then download and import every ready candidate. Returns per-file results."""
    from ..importers.db_import import import_export

    results = []
    for item in poll(conn, client, folder_id, now):
        f: DriveFile = item["file"]
        work = staging / f.id
        shutil.rmtree(work, ignore_errors=True)
        work.mkdir(parents=True)
        try:
            with conn.transaction():
                conn.execute("""update archive.collector_files set status = 'queued', attempts = attempts + 1
                                where drive_file_id = %s""", (f.id,))
            if item["kind"] == "zip":
                local = work / f.name.replace("/", "_")
                client.download(f.id, local)
                if f.md5 and _md5(local) != f.md5:
                    raise OSError("downloaded ZIP checksum does not match Google Drive")
            else:
                download_folder(client, f, work)
                local = work / f.name
            out = import_export(conn, storage, local, source="drive", source_ref=f.id, source_name=f.name,
                                source_modified_at=f.modified_time)
            status = {"completed": "imported", "duplicate": "imported"}.get(out.status, "failed")
            if out.status == "needs_attention":
                status = "ignored"
            with conn.transaction():
                conn.execute("""update archive.collector_files set status = %s, import_id = %s, last_error = %s
                                where drive_file_id = %s""",
                             (status, out.import_id, (out.report or {}).get("error"), f.id))
            results.append({"file": f.name, "status": out.status, "import_id": out.import_id})
        except Exception as e:  # recorded; retried on the next poll
            log.exception("collect failed", extra={"fields": {"file": f.name}})
            with conn.transaction():
                conn.execute("""update archive.collector_files set status = 'failed', last_error = %s
                                where drive_file_id = %s""", (f"{type(e).__name__}: {e}"[:2000], f.id))
            results.append({"file": f.name, "status": "error", "error": str(e)})
        finally:
            shutil.rmtree(work, ignore_errors=True)
    return results
