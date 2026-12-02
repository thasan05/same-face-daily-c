"""Runtime configuration from environment variables (systemd loads /etc/sfe/sfe.env).

Secrets come only from the environment or files referenced by it, never from the database
or the repository. Project behaviour (start date, timezone, polling interval, ...) lives in
the `archive.project_settings` table so the owner can change it from the admin dashboard.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _env(name: str, default: str | None = None) -> str | None:
    value = os.environ.get(name)
    if value is None or value == "":
        return default
    return value


def _env_file(name: str) -> str | None:
    """Support NAME_FILE=/path for secrets (systemd credentials, Docker secrets)."""
    path = _env(f"{name}_FILE")
    if path:
        return Path(path).read_text().strip()
    return _env(name)


@dataclass(frozen=True)
class Settings:
    database_url: str | None
    state_dir: Path
    storage_backend: str  # local | s3
    storage_local_root: Path
    s3_endpoint: str | None
    s3_region: str
    s3_access_key_id: str | None
    s3_secret_access_key: str | None
    bucket_private: str
    bucket_public: str
    public_media_base_url: str | None
    drive_credentials_file: str | None
    drive_auth_mode: str  # service_account | oauth_user
    smtp_host: str | None
    smtp_port: int
    smtp_user: str | None
    smtp_password: str | None
    smtp_from: str | None
    smtp_starttls: bool
    telegram_bot_token: str | None
    healthcheck_url: str | None
    site_revalidate_url: str | None
    revalidate_secret: str | None
    backup_age_recipient: str | None
    worker_name: str = field(default_factory=lambda: os.environ.get("SFE_WORKER_NAME") or os.uname().nodename)

    @classmethod
    def from_env(cls) -> Settings:
        state = Path(_env("SFE_STATE_DIR", "./var") or "./var").resolve()
        return cls(
            database_url=_env_file("SFE_DATABASE_URL"),
            state_dir=state,
            storage_backend=_env("SFE_STORAGE_BACKEND", "local") or "local",
            storage_local_root=Path(_env("SFE_STORAGE_LOCAL_ROOT", str(state / "storage")) or ""),
            s3_endpoint=_env("SFE_S3_ENDPOINT"),
            s3_region=_env("SFE_S3_REGION", "auto") or "auto",
            s3_access_key_id=_env_file("SFE_S3_ACCESS_KEY_ID"),
            s3_secret_access_key=_env_file("SFE_S3_SECRET_ACCESS_KEY"),
            bucket_private=_env("SFE_BUCKET_PRIVATE", "sfe-private") or "sfe-private",
            bucket_public=_env("SFE_BUCKET_PUBLIC", "sfe-public") or "sfe-public",
            public_media_base_url=_env("SFE_PUBLIC_MEDIA_BASE_URL"),
            drive_credentials_file=_env("SFE_DRIVE_CREDENTIALS_FILE"),
            drive_auth_mode=_env("SFE_DRIVE_AUTH_MODE", "auto") or "auto",
            smtp_host=_env("SFE_SMTP_HOST"),
            smtp_port=int(_env("SFE_SMTP_PORT", "587") or 587),
            smtp_user=_env("SFE_SMTP_USER"),
            smtp_password=_env_file("SFE_SMTP_PASSWORD"),
            smtp_from=_env("SFE_SMTP_FROM"),
            smtp_starttls=(_env("SFE_SMTP_STARTTLS", "true") or "true").lower() == "true",
            telegram_bot_token=_env_file("SFE_TELEGRAM_BOT_TOKEN"),
            healthcheck_url=_env("SFE_HEALTHCHECK_URL"),
            site_revalidate_url=_env("SFE_SITE_REVALIDATE_URL"),
            revalidate_secret=_env_file("SFE_REVALIDATE_SECRET"),
            backup_age_recipient=_env("SFE_BACKUP_AGE_RECIPIENT"),
        )

    def require_db(self) -> str:
        if not self.database_url:
            raise SystemExit("SFE_DATABASE_URL is not set")
        return self.database_url
