#!/usr/bin/env python3
"""NEI v4 lightweight Tailscale-only sync server (stdlib-only Python 3)."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import sys
import threading
import time
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

HOST = os.environ.get("NEI_SYNC_HOST", "127.0.0.1")
PORT = int(os.environ.get("NEI_SYNC_PORT", "8787"))
DATA_DIR = Path(os.environ.get("NEI_SYNC_DATA_DIR", "/var/lib/nei-sync"))
TOKEN_FILE = Path(os.environ.get("NEI_SYNC_TOKEN_FILE", "/etc/nei-sync/token"))
MAX_HISTORY = int(os.environ.get("NEI_SYNC_MAX_HISTORY", "10"))
MAX_BODY_BYTES = int(os.environ.get("NEI_SYNC_MAX_BODY_BYTES", str(128 * 1024 * 1024)))

SNAPSHOT_FILE = DATA_DIR / "snapshot.json"
META_FILE = DATA_DIR / "meta.json"
ATTACHMENTS_DIR = DATA_DIR / "attachments"
HISTORY_DIR = DATA_DIR / "history"

SAFE_FILENAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")
LOCK = threading.Lock()


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def load_token() -> str:
    env_tok = os.environ.get("NEI_SYNC_TOKEN", "").strip()
    if env_tok:
        return env_tok
    if TOKEN_FILE.is_file():
        return TOKEN_FILE.read_text(encoding="utf-8").strip()
    return ""


def atomic_write_bytes(path: Path, data: bytes) -> None:
    tmp = path.with_suffix(path.suffix + f".tmp.{os.getpid()}.{time.time_ns()}")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def read_meta() -> dict:
    if not META_FILE.is_file():
        return {
            "head_seq": 0,
            "snapshot_sha256": None,
            "updated_at": None,
            "device_id": None,
        }
    try:
        return json.loads(META_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {
            "head_seq": 0,
            "snapshot_sha256": None,
            "updated_at": None,
            "device_id": None,
        }


def list_attachments() -> list[str]:
    if not ATTACHMENTS_DIR.is_dir():
        return []
    return sorted(
        p.name
        for p in ATTACHMENTS_DIR.iterdir()
        if p.is_file() and not p.name.startswith(".") and ".tmp." not in p.name
    )


def validate_attachment_name(raw_name: str) -> str | None:
    name = unquote(raw_name).strip()
    if not name or "/" in name or "\\" in name or ".." in name:
        return None
    if not SAFE_FILENAME_RE.match(name):
        return None
    return name


def prune_history() -> None:
    if not HISTORY_DIR.is_dir():
        return
    files = sorted(
        (p for p in HISTORY_DIR.iterdir() if p.is_file() and p.name.endswith(".json")),
        key=lambda p: p.name,
    )
    overflow = len(files) - MAX_HISTORY
    if overflow > 0:
        for old in files[:overflow]:
            try:
                old.unlink()
            except OSError:
                pass


class NeiSyncHandler(BaseHTTPRequestHandler):
    server_version = "NEI-Sync/1.0"

    def log_message(self, fmt: str, *args) -> None:
        sys.stdout.write(f"[{utc_now_iso()}] {self.address_string()} {fmt % args}\n")
        sys.stdout.flush()

    def _add_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
        self.send_header("Access-Control-Max-Age", "86400")

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._add_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _check_auth(self) -> bool:
        expected = load_token()
        if not expected:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "server token not configured"})
            return False
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "missing bearer token"})
            return False
        provided = auth[len("Bearer ") :].strip()
        if not hmac.compare_digest(provided, expected):
            self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "invalid bearer token"})
            return False
        return True

    def _read_body(self) -> bytes | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid content-length"})
            return None
        if length < 0 or length > MAX_BODY_BYTES:
            self._send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "payload too large"})
            return None
        return self.rfile.read(length) if length > 0 else b""

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self._add_cors_headers()
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/health":
            with LOCK:
                meta = read_meta()
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "server_version": "1.0.0",
                    "head_seq": meta.get("head_seq", 0),
                    "snapshot_sha256": meta.get("snapshot_sha256"),
                    "updated_at": meta.get("updated_at"),
                },
            )
            return

        if not self._check_auth():
            return

        if path == "/v1/state":
            with LOCK:
                meta = read_meta()
                attachments = list_attachments()
            self._send_json(
                HTTPStatus.OK,
                {
                    "head_seq": meta.get("head_seq", 0),
                    "snapshot_sha256": meta.get("snapshot_sha256"),
                    "updated_at": meta.get("updated_at"),
                    "device_id": meta.get("device_id"),
                    "attachments": attachments,
                },
            )
            return

        if path == "/v1/snapshot":
            with LOCK:
                if not SNAPSHOT_FILE.is_file():
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "no snapshot on server yet"})
                    return
                meta = read_meta()
                snap_bytes = SNAPSHOT_FILE.read_bytes()
            snapshot = json.loads(snap_bytes.decode("utf-8"))
            self._send_json(
                HTTPStatus.OK,
                {
                    "head_seq": meta.get("head_seq", 0),
                    "snapshot_sha256": meta.get("snapshot_sha256"),
                    "updated_at": meta.get("updated_at"),
                    "device_id": meta.get("device_id"),
                    "snapshot": snapshot,
                },
            )
            return

        if path.startswith("/v1/attachments/"):
            rel = path[len("/v1/attachments/") :]
            safe_name = validate_attachment_name(rel)
            if not safe_name:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid attachment name"})
                return
            target = ATTACHMENTS_DIR / safe_name
            if not target.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "attachment not found"})
                return
            data = target.read_bytes()
            self.send_response(HTTPStatus.OK)
            self._add_cors_headers()
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path != "/v1/snapshot":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})
            return

        if not self._check_auth():
            return

        raw = self._read_body()
        if raw is None:
            return
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid json"})
            return

        if not isinstance(body, dict) or not isinstance(body.get("snapshot"), dict):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "missing snapshot object"})
            return

        base_seq = body.get("base_seq")
        force = bool(body.get("force", False))
        device_id = str(body.get("device_id") or "unknown")[:128]
        snapshot = body["snapshot"]

        with LOCK:
            meta = read_meta()
            current_seq = int(meta.get("head_seq", 0))
            if not force and base_seq is not None and int(base_seq) != current_seq:
                current_snapshot = None
                if SNAPSHOT_FILE.is_file():
                    current_snapshot = json.loads(SNAPSHOT_FILE.read_text(encoding="utf-8"))
                self._send_json(
                    HTTPStatus.CONFLICT,
                    {
                        "error": "conflict",
                        "head_seq": current_seq,
                        "snapshot_sha256": meta.get("snapshot_sha256"),
                        "updated_at": meta.get("updated_at"),
                        "device_id": meta.get("device_id"),
                        "snapshot": current_snapshot,
                    },
                )
                return

            if SNAPSHOT_FILE.is_file() and current_seq > 0:
                backup_path = HISTORY_DIR / f"seq_{current_seq:08d}.json"
                atomic_write_bytes(backup_path, SNAPSHOT_FILE.read_bytes())
                prune_history()

            snap_bytes = json.dumps(snapshot, ensure_ascii=False).encode("utf-8")
            sha = hashlib.sha256(snap_bytes).hexdigest()
            next_seq = current_seq + 1
            now_iso = utc_now_iso()
            next_meta = {
                "head_seq": next_seq,
                "snapshot_sha256": sha,
                "updated_at": now_iso,
                "device_id": device_id,
            }

            atomic_write_bytes(SNAPSHOT_FILE, snap_bytes)
            atomic_write_bytes(META_FILE, json.dumps(next_meta, indent=2).encode("utf-8"))

        self._send_json(
            HTTPStatus.OK,
            {
                "ok": True,
                **next_meta,
            },
        )

    def do_PUT(self) -> None:
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/v1/attachments/"):
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})
            return

        if not self._check_auth():
            return

        rel = parsed.path[len("/v1/attachments/") :]
        safe_name = validate_attachment_name(rel)
        if not safe_name:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid attachment name"})
            return

        raw = self._read_body()
        if raw is None:
            return

        target = ATTACHMENTS_DIR / safe_name
        with LOCK:
            atomic_write_bytes(target, raw)

        self._send_json(
            HTTPStatus.OK,
            {
                "ok": True,
                "name": safe_name,
                "size": len(raw),
                "sha256": hashlib.sha256(raw).hexdigest(),
            },
        )


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    ATTACHMENTS_DIR.mkdir(parents=True, exist_ok=True)
    HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer((HOST, PORT), NeiSyncHandler)
    sys.stdout.write(f"NEI Sync server listening on http://{HOST}:{PORT}\n")
    sys.stdout.flush()
    server.serve_forever()


if __name__ == "__main__":
    main()
