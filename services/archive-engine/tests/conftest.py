import os
import uuid

import psycopg
import pytest

from sfe.db import connect
from sfe.db.migrate import migrate
from sfe.jobs import JobContext
from sfe.storage import LocalStorage

ADMIN_URL = os.environ.get("SFE_TEST_DATABASE_URL")


def _with_db(url: str, name: str) -> str:
    base, _, _ = url.rpartition("/")
    return f"{base}/{name}"


@pytest.fixture
def db_url():
    """A fresh, fully migrated database per test (fast enough: ~0.3 s)."""
    if not ADMIN_URL:
        pytest.skip("SFE_TEST_DATABASE_URL not set")
    name = f"sfe_test_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f'create database "{name}"')
    url = _with_db(ADMIN_URL, name)
    migrate(url)
    yield url
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f'drop database "{name}" with (force)')


@pytest.fixture
def conn(db_url):
    c = connect(db_url, actor="test")
    yield c
    c.close()


@pytest.fixture
def storage(tmp_path):
    return LocalStorage(tmp_path / "storage", {"private": "sfe-private", "public": "sfe-public"})


@pytest.fixture
def ctx(conn, storage):
    class S:
        site_revalidate_url = None
        revalidate_secret = None
        worker_name = "test-worker"
    return JobContext(conn=conn, settings=S(), storage=storage)
