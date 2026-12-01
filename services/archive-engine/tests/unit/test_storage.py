import boto3
import pytest
from moto import mock_aws

from sfe.storage import ImmutableObjectError, LocalStorage, S3Storage, original_key


def _check_contract(st):
    assert not st.exists("private", "originals/ab/x.jpg")
    assert st.put_immutable("private", "originals/ab/x.jpg", b"one") is True
    assert st.put_immutable("private", "originals/ab/x.jpg", b"one") is False  # idempotent
    with pytest.raises(ImmutableObjectError):
        st.put_immutable("private", "originals/ab/x.jpg", b"two")
    with pytest.raises(ImmutableObjectError):
        st.put_bytes("private", "originals/ab/x.jpg", b"two")
    assert st.get_bytes("private", "originals/ab/x.jpg") == b"one"
    st.put_bytes("public", "manifest/v1/archive.json", b"{}", overwrite=True)
    st.put_bytes("public", "manifest/v1/archive.json", b"{1}", overwrite=True)
    assert st.get_bytes("public", "manifest/v1/archive.json") == b"{1}"
    assert st.list("private") == [("originals/ab/x.jpg", 3)]
    assert st.usage("public") == (1, 3)


def test_local_storage_contract(tmp_path):
    st = LocalStorage(tmp_path, {"private": "p", "public": "q"})
    _check_contract(st)
    assert (tmp_path / "q" / "manifest/v1/archive.json").stat().st_mode & 0o777 == 0o644


def test_local_storage_rejects_traversal(tmp_path):
    st = LocalStorage(tmp_path, {"private": "p", "public": "q"})
    with pytest.raises(ValueError):
        st.put_bytes("private", "../../etc/x", b"x")


@mock_aws
def test_s3_storage_contract():
    client = boto3.client("s3", region_name="us-east-1")
    client.create_bucket(Bucket="sfe-private")
    client.create_bucket(Bucket="sfe-public")
    st = S3Storage(client, {"private": "sfe-private", "public": "sfe-public"})
    _check_contract(st)
    head = client.head_object(Bucket="sfe-public", Key="manifest/v1/archive.json")
    assert head["ContentType"] == "application/json"


def test_original_key_is_content_addressed():
    sha = "ab" + "0" * 62
    assert original_key(sha, "JPEG") == f"originals/ab/{sha}.jpg"
