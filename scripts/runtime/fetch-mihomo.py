#!/usr/bin/env python3
"""Fetch and verify the latest (or pinned) official Mihomo Windows runtime binary."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import fnmatch
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile

USER_AGENT = "Ant-Browser-Runtime-Fetch"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().lower()


def is_valid_pe(path: Path) -> bool:
    if not path.is_file() or path.stat().st_size == 0:
        return False
    with path.open("rb") as f:
        return f.read(2) == b"MZ"


def check_mihomo_version(exe_path: Path) -> tuple[bool, str]:
    try:
        proc = subprocess.run(
            [str(exe_path), "-v"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=20,
            check=False,
        )
    except OSError as exc:
        return False, f"failed to execute {exe_path}: {exc}"
    except subprocess.TimeoutExpired:
        return False, f"timed out executing {exe_path} -v"
    output = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
    if proc.returncode != 0:
        return False, f"{exe_path} -v exited {proc.returncode}: {output}"
    if "mihomo" not in output.lower():
        return False, f"{exe_path} -v output missing 'Mihomo': {output}"
    first_line = output.splitlines()[0].strip() if output else ""
    return True, first_line


def asset_matches_patterns(asset_name: str, tag: str, patterns: list[str]) -> bool:
    if not patterns:
        return True
    if not asset_name or not tag:
        return False
    expected_names = {p.format(tag=tag) for p in patterns}
    return asset_name in expected_names


def is_existing_valid(exe_path: Path, meta_path: Path, asset_patterns: list[str] | None = None) -> bool:
    if not is_valid_pe(exe_path):
        return False
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return False
        expected_sha = str(meta.get("exe_sha256", "")).strip().lower()
        if not expected_sha or sha256_file(exe_path) != expected_sha:
            return False
        if asset_patterns and not asset_matches_patterns(
            str(meta.get("asset", "")).strip(),
            str(meta.get("tag", "")).strip(),
            asset_patterns,
        ):
            return False
    if sys.platform.startswith("win"):
        ok, _ = check_mihomo_version(exe_path)
        if not ok:
            return False
    return True


def build_request(url: str, accept: str = "application/vnd.github+json") -> urllib.request.Request:
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": accept,
    }
    token = (os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return urllib.request.Request(url, headers=headers)


def fetch_json(url: str) -> dict:
    req = build_request(url)
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read().decode("utf-8")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError(f"unexpected JSON response from {url}")
    return data


def download_file(url: str, dest: Path) -> None:
    req = build_request(url, accept="application/octet-stream")
    with urllib.request.urlopen(req, timeout=180) as resp, dest.open("wb") as out:
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)


def select_asset(release: dict, patterns: list[str], tag: str) -> dict:
    assets = release.get("assets") or []
    by_name = {
        str(asset.get("name", "")): asset
        for asset in assets
        if isinstance(asset, dict) and asset.get("name")
    }
    for pattern in patterns:
        candidate_name = pattern.format(tag=tag)
        if candidate_name in by_name:
            return by_name[candidate_name]
    raise RuntimeError(
        f"no matching asset for tag {tag}; tried patterns {patterns}"
    )


def fetch_entry(root_dir: Path, entry: dict, version_override: str, if_missing: bool, force: bool) -> None:
    rel_path = str(entry.get("path", "")).strip()
    if not rel_path:
        raise ValueError("manifest entry has empty path")
    exe_path = (root_dir / rel_path.replace("/", os.sep)).resolve()
    meta_rel = str(entry.get("metadata_path", "bin/.mihomo-release.json")).strip()
    meta_path = (root_dir / meta_rel.replace("/", os.sep)).resolve()

    source = entry.get("source") or {}
    patterns = [str(p) for p in (source.get("asset_patterns") or []) if str(p).strip()]

    if if_missing and not force and is_existing_valid(exe_path, meta_path, patterns):
        sha = sha256_file(exe_path)
        print(f"[OK] existing runtime valid, skipping download -> {rel_path} (sha256={sha})")
        return

    if source.get("type") != "github-release":
        raise ValueError(f"unsupported source type: {source.get('type')}")

    repo = str(source.get("repo", "")).strip()
    if not repo:
        raise ValueError("manifest source.repo is required")

    target_release = version_override.strip() if version_override else str(source.get("release", "latest")).strip()
    if not target_release or target_release.lower() == "latest":
        api_url = f"https://api.github.com/repos/{repo}/releases/latest"
    else:
        api_url = f"https://api.github.com/repos/{repo}/releases/tags/{target_release}"

    release = fetch_json(api_url)
    tag = str(release.get("tag_name", "")).strip()
    if not tag:
        raise RuntimeError(f"release metadata missing tag_name from {api_url}")

    if not patterns:
        raise ValueError("manifest source.asset_patterns is empty")

    asset = select_asset(release, patterns, tag)
    asset_name = str(asset.get("name", "")).strip()
    download_url = str(asset.get("browser_download_url", "")).strip()
    if not download_url:
        raise RuntimeError(f"asset {asset_name} missing browser_download_url")

    verify_digest = bool(source.get("verify_github_digest", True))
    raw_digest = str(asset.get("digest") or "").strip()
    expected_zip_sha = ""
    if verify_digest:
        if not raw_digest.lower().startswith("sha256:"):
            raise RuntimeError(
                f"asset {asset_name} missing official sha256 digest metadata (got {raw_digest!r})"
            )
        expected_zip_sha = raw_digest.split(":", 1)[1].strip().lower()
        if len(expected_zip_sha) != 64:
            raise RuntimeError(f"asset {asset_name} has invalid sha256 digest length: {expected_zip_sha!r}")

    archive_glob = str(source.get("archive_exe_glob", "mihomo*.exe")).strip()
    exe_path.parent.mkdir(parents=True, exist_ok=True)
    meta_path.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="mihomo-fetch-") as tmp_dir_str:
        zip_path = Path(tmp_dir_str) / asset_name
        download_file(download_url, zip_path)
        actual_zip_sha = sha256_file(zip_path)
        if verify_digest and actual_zip_sha != expected_zip_sha:
            raise RuntimeError(
                f"zip sha256 mismatch for {asset_name}: expected {expected_zip_sha}, got {actual_zip_sha}"
            )

        with zipfile.ZipFile(zip_path, "r") as zf:
            matches = [
                info
                for info in zf.infolist()
                if not info.is_dir() and fnmatch.fnmatchcase(Path(info.filename).name.lower(), archive_glob.lower())
            ]
            if len(matches) != 1:
                names = [i.filename for i in zf.infolist() if not i.is_dir()]
                raise RuntimeError(
                    f"expected exactly 1 binary matching {archive_glob!r} in {asset_name}, found {len(matches)} (entries: {names})"
                )
            member = matches[0]
            fd, tmp_exe_str = tempfile.mkstemp(prefix=".mihomo-", suffix=".tmp", dir=str(exe_path.parent))
            os.close(fd)
            tmp_exe_path = Path(tmp_exe_str)
            try:
                with zf.open(member, "r") as src, tmp_exe_path.open("wb") as dst:
                    while True:
                        chunk = src.read(1024 * 1024)
                        if not chunk:
                            break
                        dst.write(chunk)
                if not is_valid_pe(tmp_exe_path):
                    raise RuntimeError(f"extracted file {member.filename} is not a valid PE executable (missing MZ header)")
                os.replace(tmp_exe_path, exe_path)
            except BaseException:
                if tmp_exe_path.exists():
                    tmp_exe_path.unlink(missing_ok=True)
                raise

    if sys.platform.startswith("win"):
        ok, info = check_mihomo_version(exe_path)
        if not ok:
            raise RuntimeError(info)

    exe_sha = sha256_file(exe_path)
    meta = {
        "repo": repo,
        "tag": tag,
        "asset": asset_name,
        "download_url": download_url,
        "zip_sha256": actual_zip_sha,
        "exe_sha256": exe_sha,
        "fetched_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print(f"[OK] fetched {repo} {tag} ({asset_name}) -> {rel_path} (sha256={exe_sha})")


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch and verify official Mihomo runtime binary")
    parser.add_argument("--target", default="windows-amd64", help="Target platform (default: windows-amd64)")
    parser.add_argument("--manifest", default="packaging/runtime-manifest.json", help="Runtime manifest path")
    parser.add_argument("--version", default="latest", help="Release tag override (default: latest)")
    parser.add_argument("--if-missing", action="store_true", help="Skip download if existing binary is valid")
    parser.add_argument("--force", action="store_true", help="Force re-download even with --if-missing")
    args = parser.parse_args()

    root_dir = Path(__file__).resolve().parents[2]
    manifest_path = Path(args.manifest)
    if not manifest_path.is_absolute():
        manifest_path = (root_dir / manifest_path).resolve()
    if not manifest_path.is_file():
        print(f"[ERROR] runtime manifest not found: {manifest_path}", file=sys.stderr)
        return 1

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    files = manifest.get("files") or []
    entries = [
        item
        for item in files
        if isinstance(item, dict) and args.target in (item.get("targets") or [])
    ]
    if not entries:
        print(f"[ERROR] no runtime entries found for target: {args.target}", file=sys.stderr)
        return 1

    try:
        for entry in entries:
            fetch_entry(root_dir, entry, args.version, args.if_missing, args.force)
    except urllib.error.HTTPError as exc:
        print(f"[ERROR] GitHub HTTP error {exc.code}: {exc.reason} ({exc.url})", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"[ERROR] runtime fetch failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
