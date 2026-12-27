"""Download raw inputs into data/raw and record provenance in a manifest.

Every file gets: source code, requested URL, final URL after redirects,
HTTP Last-Modified, byte size, SHA-256 and retrieval time. Files that already
exist with a manifest entry are skipped unless ``force`` is set.
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

from .config import RAW_DIR, USER_AGENT, ensure_dirs
from .sources import DOWNLOADS, Download

log = logging.getLogger(__name__)
MANIFEST = RAW_DIR / "manifest.json"
CHUNK = 1 << 20


def _load_manifest() -> dict:
    if MANIFEST.exists():
        return json.loads(MANIFEST.read_text(encoding="utf-8"))
    return {}


def _save_manifest(m: dict) -> None:
    MANIFEST.write_text(json.dumps(m, indent=2, sort_keys=True), encoding="utf-8")


def _params(d: Download) -> list[tuple[str, str]]:
    # WCS needs the "subset" key twice; keys like "subset2" are folded back.
    return [("subset" if k.startswith("subset") else k, v) for k, v in d.params.items()]


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(CHUNK), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(d: Download, *, force: bool = False, session: requests.Session | None = None) -> dict:
    ensure_dirs()
    manifest = _load_manifest()
    dest = RAW_DIR / d.dest
    if dest.exists() and d.dest in manifest and not force:
        log.info("skip %s (already downloaded)", d.dest)
        return manifest[d.dest]

    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    s = session or requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    started = time.monotonic()
    with s.get(d.url, params=_params(d) or None, stream=True, timeout=(30, 300), allow_redirects=True) as r:
        r.raise_for_status()
        ctype = r.headers.get("Content-Type", "")
        if d.dest.endswith(".tif") and ("xml" in ctype or "html" in ctype):
            raise RuntimeError(f"{d.dest}: expected a GeoTIFF but got {ctype}: {r.text[:300]}")
        with tmp.open("wb") as fh:
            for chunk in r.iter_content(CHUNK):
                fh.write(chunk)
        final_url = r.url
        last_modified = r.headers.get("Last-Modified")
    tmp.replace(dest)
    entry = {
        "source_code": d.source_code,
        "url": d.url,
        "final_url": final_url,
        "last_modified": last_modified,
        "bytes": dest.stat().st_size,
        "sha256": sha256_of(dest),
        "retrieved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "description": d.description,
    }
    manifest = _load_manifest()  # re-read: parallel runs may have written
    manifest[d.dest] = entry
    _save_manifest(manifest)
    log.info("fetched %s (%.1f MB in %.0fs)", d.dest, entry["bytes"] / 1e6, time.monotonic() - started)
    return entry


def fetch_all(*, only: set[str] | None = None, force: bool = False) -> None:
    with requests.Session() as s:
        for d in DOWNLOADS:
            if only and d.source_code not in only:
                continue
            for attempt in range(3):
                try:
                    fetch(d, force=force, session=s)
                    break
                except (requests.RequestException, RuntimeError) as exc:
                    log.warning("attempt %d failed for %s: %s", attempt + 1, d.dest, exc)
                    if attempt == 2:
                        raise
                    time.sleep(5 * (attempt + 1))


def manifest_entry(dest: str) -> dict | None:
    return _load_manifest().get(dest)
