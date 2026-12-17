"""Content-addressed upload storage (contract v1.1).

Uploads are cached locally under `<RS_VAR_DIR>/uploads/<sha256><ext>`.
Vercel deployments persist originals in a private Blob store. The Unity Catalog
adapter also supports reading legacy uploads and running the Databricks demo.
"""

from __future__ import annotations

import hashlib
import io
import logging
import re
import tempfile
import threading
from pathlib import Path

from ..config import settings

log = logging.getLogger("recovery.blob_store")
VOLUME_NAME = "rs_uploads"


class BlobStore:
    def __init__(self) -> None:
        self._volume_ready = False
        self._lock = threading.Lock()
        self.last_error: str | None = None

    # ------------------------------------------------------------------ paths
    @property
    def local_dir(self) -> Path:
        d = Path(settings.var_dir) / "uploads"
        d.mkdir(parents=True, exist_ok=True)
        return d

    def local_path(self, sha: str, ext: str) -> Path:
        return self.local_dir / f"{sha}{ext}"

    def volume_dir(self) -> str:
        return f"/Volumes/{settings.databricks_catalog}/{settings.databricks_schema}/{VOLUME_NAME}"

    def volume_path(self, sha: str, ext: str) -> str:
        return f"{self.volume_dir()}/{sha}{ext}"

    def is_safe_volume_path(self, path: str) -> bool:
        return bool(re.fullmatch(re.escape(self.volume_dir()) + r"/[0-9a-f]{64}\.(pdf|png|jpg|jpeg|txt|md|json|glb|gltf)", path))

    # ------------------------------------------------------------------ write/read
    @staticmethod
    def sha256(data: bytes) -> str:
        return hashlib.sha256(data).hexdigest()

    def put_local(self, data: bytes, ext: str) -> tuple[str, Path]:
        sha = self.sha256(data)
        path = self.local_path(sha, ext)
        if not path.exists():
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
                tmp = Path(file.name)
                try:
                    file.write(data)
                    file.close()
                    tmp.replace(path)
                finally:
                    tmp.unlink(missing_ok=True)
        return sha, path

    def _client(self):
        from databricks.sdk import WorkspaceClient

        if settings.databricks_token:
            return WorkspaceClient(host=settings.databricks_host or f"https://{settings.databricks_server_hostname}", token=settings.databricks_token)
        return WorkspaceClient()  # Databricks App service principal (DATABRICKS_CLIENT_ID/SECRET)

    def ensure_volume(self) -> bool:
        from databricks.sdk.errors import AlreadyExists, NotFound
        from databricks.sdk.service.catalog import VolumeType

        with self._lock:
            if self._volume_ready:
                return True
            has_auth = settings.databricks_token or (settings.databricks_client_id and settings.databricks_client_secret)
            if not (settings.databricks_enabled and settings.databricks_server_hostname and has_auth):
                return False
            try:
                volumes = self._client().volumes
                catalog, schema = settings.databricks_catalog, settings.databricks_schema
                try:
                    volumes.read(f"{catalog}.{schema}.{VOLUME_NAME}")
                except NotFound:
                    try:
                        volumes.create(catalog, schema, VOLUME_NAME, VolumeType.MANAGED,
                                       comment="Re-Source intake uploads (content-addressed by sha256)")
                    except AlreadyExists:
                        pass  # Another worker created the same volume.
                self._volume_ready = True
            except Exception as exc:  # noqa: BLE001
                self.last_error = f"volume unavailable: {str(exc)[:200]}"
                log.warning(self.last_error)
            return self._volume_ready

    def mirror(self, sha: str, ext: str) -> str | None:
        if not settings.blob_enabled:
            return self.mirror_volume(sha, ext)

        from vercel.blob.sync import put_blob

        pathname = f"uploads/{sha}{ext}"
        try:
            put_blob(pathname, self.local_path(sha, ext).read_bytes(),
                     access="private", allow_overwrite=True, content_type="application/octet-stream")
            return f"blob://{pathname}"
        except Exception as exc:  # noqa: BLE001
            self.last_error = f"Vercel Blob write failed ({type(exc).__name__})"
            log.warning(self.last_error)
            return None

    def mirror_volume(self, sha: str, ext: str) -> str | None:
        if not self.ensure_volume():
            return None
        vpath = self.volume_path(sha, ext)
        try:
            data = self.local_path(sha, ext).read_bytes()
            self._client().files.upload(vpath, io.BytesIO(data), overwrite=True)
            return vpath
        except Exception as exc:  # noqa: BLE001
            self.last_error = f"mirror failed: {str(exc)[:200]}"
            log.warning(self.last_error)
            return None

    def read(self, sha: str, ext: str, volume_uri: str | None = None) -> bytes:
        path = self.local_path(sha, ext)
        if path.exists():
            return path.read_bytes()
        pathname = f"uploads/{sha}{ext}"
        if settings.blob_enabled and volume_uri == f"blob://{pathname}":
            from vercel.blob.sync import get_blob

            data = get_blob(pathname, access="private").body
        elif volume_uri == self.volume_path(sha, ext) and self.is_safe_volume_path(volume_uri):
            data = self._client().files.download(volume_uri).contents.read()
        else:
            raise FileNotFoundError(f"blob {sha}{ext} not available")
        if self.sha256(data) != sha:
            raise ValueError("durable copy hash mismatch")
        self.put_local(data, ext)
        return data


blob_store = BlobStore()
