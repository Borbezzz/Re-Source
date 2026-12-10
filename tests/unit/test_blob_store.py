from dataclasses import replace
from unittest.mock import Mock

from databricks.sdk.errors import NotFound
from databricks.sdk.service.catalog import VolumeType

from recovery.adapters import blob_store


def test_upload_uses_unity_catalog_without_a_sql_warehouse(monkeypatch, tmp_path):
    settings = replace(blob_store.settings, var_dir=tmp_path, databricks_enabled=True,
                       databricks_server_hostname="workspace.example.com", databricks_token="test-token",
                       databricks_http_path="")
    monkeypatch.setattr(blob_store, "settings", settings)

    store = blob_store.BlobStore()
    client = Mock()
    monkeypatch.setattr(store, "_client", lambda: client)
    catalog, schema = settings.databricks_catalog, settings.databricks_schema
    data = b"upload contents"
    sha, _ = store.put_local(data, ".txt")

    assert store.mirror(sha, ".txt") == store.volume_path(sha, ".txt")
    client.volumes.read.assert_called_once_with(f"{catalog}.{schema}.rs_uploads")
    client.volumes.create.assert_not_called()
    path, contents = client.files.upload.call_args.args
    assert path == store.volume_path(sha, ".txt")
    assert contents.read() == data

    another_store = blob_store.BlobStore()
    monkeypatch.setattr(another_store, "_client", lambda: client)
    client.volumes.read.side_effect = NotFound("missing volume")
    assert another_store.ensure_volume()
    assert client.volumes.create.call_args.args == (catalog, schema, "rs_uploads", VolumeType.MANAGED)
