#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TARGET="${1:-}"
MANIFEST_PATH="${2:-$ROOT_DIR/packaging/runtime-manifest.json}"

if [[ -z "$TARGET" ]]; then
  echo "Usage: $0 <target> [manifest-path]" >&2
  echo "Example: $0 windows-amd64" >&2
  exit 1
fi

if [[ ! -f "$MANIFEST_PATH" ]]; then
  echo "[ERROR] runtime manifest not found: $MANIFEST_PATH" >&2
  exit 1
fi

PYTHON_BIN=""
for candidate in python3 python py; do
  if ! command -v "$candidate" >/dev/null 2>&1; then
    continue
  fi
  if "$candidate" -c "import sys" >/dev/null 2>&1; then
    PYTHON_BIN="$candidate"
    break
  fi
done

if [[ -z "$PYTHON_BIN" ]]; then
  echo "[ERROR] python3 (or python) is required for runtime verification" >&2
  exit 1
fi

"$PYTHON_BIN" - "$ROOT_DIR" "$TARGET" "$MANIFEST_PATH" <<'PY'
import hashlib
import json
import os
import subprocess
import sys

root_dir = sys.argv[1]
target = sys.argv[2]
manifest_path = sys.argv[3]

with open(manifest_path, "r", encoding="utf-8") as f:
    manifest = json.load(f)

files = manifest.get("files", [])
if not isinstance(files, list):
    print("[ERROR] invalid manifest: files must be an array", file=sys.stderr)
    sys.exit(1)

targets = []
for item in files:
    if not isinstance(item, dict):
        continue
    item_targets = item.get("targets") or []
    if isinstance(item_targets, list) and target in item_targets:
        targets.append(item)

if not targets:
    print(f"[ERROR] no runtime entries found for target: {target}", file=sys.stderr)
    sys.exit(1)

is_windows = sys.platform.startswith("win") or os.name == "nt" or bool(os.environ.get("MSYSTEM"))

errors = []
for item in targets:
    rel_path = str(item.get("path", "")).strip()
    if not rel_path:
        errors.append("manifest entry has empty path")
        continue

    abs_path = os.path.join(root_dir, rel_path.replace("/", os.sep))
    if not os.path.isfile(abs_path):
        errors.append(f"{rel_path}: file not found (run: python scripts/runtime/fetch-mihomo.py --target {target})")
        continue

    if os.path.getsize(abs_path) == 0:
        errors.append(f"{rel_path}: file is empty")
        continue

    with open(abs_path, "rb") as f:
        magic = f.read(2)
    if magic != b"MZ":
        errors.append(f"{rel_path}: invalid PE executable header (expected MZ)")
        continue

    meta_rel = str(item.get("metadata_path", "")).strip()
    source = item.get("source") or {}
    asset_patterns = [str(p) for p in (source.get("asset_patterns") or []) if str(p).strip()]
    if meta_rel:
        meta_path = os.path.join(root_dir, meta_rel.replace("/", os.sep))
        if os.path.isfile(meta_path):
            try:
                with open(meta_path, "r", encoding="utf-8") as mf:
                    meta = json.load(mf)
            except (OSError, json.JSONDecodeError) as exc:
                errors.append(f"{meta_rel}: failed to parse metadata JSON: {exc}")
                continue
            tag = str(meta.get("tag", "")).strip()
            asset = str(meta.get("asset", "")).strip()
            zip_sha = str(meta.get("zip_sha256", "")).strip().lower()
            exe_sha = str(meta.get("exe_sha256", "")).strip().lower()
            if not tag:
                errors.append(f"{meta_rel}: missing tag")
            if asset_patterns:
                if not asset:
                    errors.append(f"{meta_rel}: missing asset")
                elif tag and asset not in {p.format(tag=tag) for p in asset_patterns}:
                    errors.append(
                        f"{meta_rel}: asset {asset!r} does not match manifest asset_patterns {asset_patterns} for tag {tag!r} "
                        f"(run: python scripts/runtime/fetch-mihomo.py --target {target} --force)"
                    )
            if not zip_sha:
                errors.append(f"{meta_rel}: missing zip_sha256")
            if not exe_sha:
                errors.append(f"{meta_rel}: missing exe_sha256")
            else:
                h = hashlib.sha256()
                with open(abs_path, "rb") as f:
                    for chunk in iter(lambda: f.read(1024 * 1024), b""):
                        h.update(chunk)
                actual = h.hexdigest().lower()
                if actual != exe_sha:
                    errors.append(f"{rel_path}: sha256 mismatch against {meta_rel} (expected {exe_sha}, got {actual})")

    if is_windows:
        try:
            proc = subprocess.run(
                [abs_path, "-v"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=20,
                check=False,
            )
            output = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
            if proc.returncode != 0:
                errors.append(f"{rel_path}: -v exited {proc.returncode}: {output}")
            elif "mihomo" not in output.lower():
                errors.append(f"{rel_path}: -v output missing 'mihomo': {output}")
        except (OSError, subprocess.TimeoutExpired) as exc:
            errors.append(f"{rel_path}: failed to run -v: {exc}")

if errors:
    print("[ERROR] runtime verification failed:", file=sys.stderr)
    for e in errors:
        print(f"  - {e}", file=sys.stderr)
    sys.exit(1)

print(f"[OK] runtime verification passed for target: {target}")
PY
