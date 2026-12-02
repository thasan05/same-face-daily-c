"""Object storage with two logical buckets: "private" and "public".

    private  originals/<sha[:2]>/<sha>.<ext>     immutable, content-addressed
             exports/<sha>.zip                   preserved copy of every imported export
             aligned/... working/... backups/...
    public   photos/<photo-id>/<variant>-<sha8>.<ext>   display variants (immutable URLs)
             artifacts/... films/... manifest/v1/...

Backends: local filesystem (development, tests, or a self-hosted fallback) and S3-compatible
(Cloudflare R2 in production). Content-addressed keys make every upload idempotent.
"""
from __future__ import annotations

import hashlib
import mimetypes
import os
import shutil
import tempfile
from abc import ABC, abstractmethod
from pathlib import Path

from ..config import Settings

IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
SHORT_CACHE = "public, max-age=300"


class ImmutableObjectError(Exception):
    pass


class Storage(ABC):
    @abstractmethod
    def exists(self, bucket: str, key: str) -> bool: ...

    @abstractmethod
    def put_bytes(self, bucket: str, key: str, data: bytes, *, content_type: str | None = None,
                  cache_control: str | None = None, overwrite: bool = False) -> None: ...

    @abstractmethod
    def put_file(self, bucket: str, key: str, path: Path, *, content_type: str | None = None,
                 cache_control: str | None = None, overwrite: bool = False) -> None: ...

    @abstractmethod
    def get_bytes(self, bucket: str, key: str) -> bytes: ...

    @abstractmethod
    def download(self, bucket: str, key: str, dest: Path) -> None: ...

    @abstractmethod
    def list(self, bucket: str, prefix: str = "") -> list[tuple[str, int]]: ...

    @abstractmethod
    def delete(self, bucket: str, key: str) -> None: ...

    def move(self, src_bucket: str, dst_bucket: str, key: str, *, cache_control: str | None = None) -> None:
        """Copy an object to the other bucket (same key) and remove the original."""
        if not self.exists(dst_bucket, key):
            self.put_bytes(dst_bucket, key, self.get_bytes(src_bucket, key), cache_control=cache_control,
                           content_type=_guess_type(key))
        self.delete(src_bucket, key)

    def put_immutable(self, bucket: str, key: str, data: bytes, **kw) -> bool:
        """Write once. Returns True if written, False if an identical object already exists."""
        if self.exists(bucket, key):
            if hashlib.sha256(self.get_bytes(bucket, key)).digest() != hashlib.sha256(data).digest():
                raise ImmutableObjectError(f"{bucket}/{key} exists with different content")
            return False
        self.put_bytes(bucket, key, data, **kw)
        return True

    def usage(self, bucket: str, prefix: str = "") -> tuple[int, int]:
        objs = self.list(bucket, prefix)
        return len(objs), sum(s for _, s in objs)


def _guess_type(key: str) -> str:
    if key.endswith(".avif"):
        return "image/avif"
    if key.endswith(".webp"):
        return "image/webp"
    return mimetypes.guess_type(key)[0] or "application/octet-stream"


class LocalStorage(Storage):
    def __init__(self, root: Path, bucket_names: dict[str, str]):
        self.root = Path(root)
        self.names = bucket_names

    def _path(self, bucket: str, key: str) -> Path:
        base = (self.root / self.names[bucket]).resolve()
        p = (base / key).resolve()
        if base not in p.parents and p != base:
            raise ValueError(f"unsafe storage key {key!r}")
        return p

    def exists(self, bucket, key):
        return self._path(bucket, key).is_file()

    def _write(self, p: Path, writer, overwrite: bool):
        if p.exists() and not overwrite:
            raise ImmutableObjectError(f"{p} exists")
        p.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=p.parent, prefix=".tmp-")
        try:
            with os.fdopen(fd, "wb") as fh:
                writer(fh)
            os.chmod(tmp, 0o644)
            os.replace(tmp, p)  # atomic
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise

    def put_bytes(self, bucket, key, data, *, content_type=None, cache_control=None, overwrite=False):
        self._write(self._path(bucket, key), lambda fh: fh.write(data), overwrite)

    def put_file(self, bucket, key, path, *, content_type=None, cache_control=None, overwrite=False):
        def w(fh):
            with open(path, "rb") as src:
                shutil.copyfileobj(src, fh)
        self._write(self._path(bucket, key), w, overwrite)

    def get_bytes(self, bucket, key):
        return self._path(bucket, key).read_bytes()

    def download(self, bucket, key, dest):
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(self._path(bucket, key), dest)

    def list(self, bucket, prefix=""):
        base = self.root / self.names[bucket]
        if not base.exists():
            return []
        out = []
        for p in base.rglob("*"):
            if p.is_file() and not p.name.startswith(".tmp-"):
                k = p.relative_to(base).as_posix()
                if k.startswith(prefix):
                    out.append((k, p.stat().st_size))
        return sorted(out)

    def delete(self, bucket, key):
        self._path(bucket, key).unlink(missing_ok=True)


class S3Storage(Storage):
    """Cloudflare R2 (or any S3-compatible service)."""

    def __init__(self, client, bucket_names: dict[str, str]):
        self.s3 = client
        self.names = bucket_names

    @classmethod
    def from_settings(cls, s: Settings) -> S3Storage:
        import boto3
        from botocore.config import Config

        # Path-style addressing and "checksum only when required" keep this compatible with
        # S3-compatible services (Supabase Storage, Cloudflare R2, MinIO), not only AWS.
        client = boto3.client(
            "s3", endpoint_url=s.s3_endpoint, region_name=s.s3_region,
            aws_access_key_id=s.s3_access_key_id, aws_secret_access_key=s.s3_secret_access_key,
            config=Config(retries={"max_attempts": 8, "mode": "adaptive"}, signature_version="s3v4",
                          s3={"addressing_style": "path"},
                          request_checksum_calculation="when_required",
                          response_checksum_validation="when_required"),
        )
        return cls(client, {"private": s.bucket_private, "public": s.bucket_public})

    def exists(self, bucket, key):
        from botocore.exceptions import ClientError
        try:
            self.s3.head_object(Bucket=self.names[bucket], Key=key)
            return True
        except ClientError as e:
            if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return False
            raise

    def _extra(self, key, content_type, cache_control):
        extra = {"ContentType": content_type or _guess_type(key)}
        if cache_control:
            extra["CacheControl"] = cache_control
        return extra

    def put_bytes(self, bucket, key, data, *, content_type=None, cache_control=None, overwrite=False):
        if not overwrite and self.exists(bucket, key):
            raise ImmutableObjectError(f"{bucket}/{key} exists")
        self.s3.put_object(Bucket=self.names[bucket], Key=key, Body=data,
                           **self._extra(key, content_type, cache_control))

    def put_file(self, bucket, key, path, *, content_type=None, cache_control=None, overwrite=False):
        if not overwrite and self.exists(bucket, key):
            raise ImmutableObjectError(f"{bucket}/{key} exists")
        self.s3.upload_file(str(path), self.names[bucket], key,
                            ExtraArgs=self._extra(key, content_type, cache_control))

    def get_bytes(self, bucket, key):
        return self.s3.get_object(Bucket=self.names[bucket], Key=key)["Body"].read()

    def download(self, bucket, key, dest):
        dest.parent.mkdir(parents=True, exist_ok=True)
        self.s3.download_file(self.names[bucket], key, str(dest))

    def list(self, bucket, prefix=""):
        out = []
        paginator = self.s3.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.names[bucket], Prefix=prefix):
            out += [(o["Key"], o["Size"]) for o in page.get("Contents", [])]
        return out

    def delete(self, bucket, key):
        self.s3.delete_object(Bucket=self.names[bucket], Key=key)


def from_settings(s: Settings) -> Storage:
    names = {"private": s.bucket_private, "public": s.bucket_public}
    if s.storage_backend == "s3":
        return S3Storage.from_settings(s)
    if s.storage_backend == "local":
        return LocalStorage(s.storage_local_root, names)
    raise ValueError(f"unknown storage backend {s.storage_backend!r}")


def original_key(sha256: str, fmt: str) -> str:
    ext = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp", "HEIF": "heic"}.get(fmt.upper(), "bin")
    return f"originals/{sha256[:2]}/{sha256}.{ext}"
