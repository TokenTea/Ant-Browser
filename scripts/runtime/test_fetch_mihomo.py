#!/usr/bin/env python3
"""Unit tests for scripts/runtime/fetch-mihomo.py and runtime-manifest.json."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parents[1]
MANIFEST_PATH = REPO_ROOT / "packaging" / "runtime-manifest.json"


def load_fetch_module():
    spec = importlib.util.spec_from_file_location("fetch_mihomo", SCRIPT_DIR / "fetch-mihomo.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


fetch_mihomo = load_fetch_module()


class FetchMihomoTest(unittest.TestCase):
    def test_manifest_prefers_compatible_and_excludes_v3(self) -> None:
        manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        entries = [
            item for item in manifest.get("files", [])
            if "windows-amd64" in (item.get("targets") or [])
        ]
        self.assertEqual(len(entries), 1)
        patterns = entries[0]["source"]["asset_patterns"]
        self.assertEqual(
            patterns,
            [
                "mihomo-windows-amd64-compatible-{tag}.zip",
                "mihomo-windows-amd64-v1-{tag}.zip",
            ],
        )
        self.assertNotIn("mihomo-windows-amd64-{tag}.zip", patterns)

    def test_select_asset_priority_and_rejects_v3_only(self) -> None:
        patterns = [
            "mihomo-windows-amd64-compatible-{tag}.zip",
            "mihomo-windows-amd64-v1-{tag}.zip",
        ]
        tag = "v1.19.35"

        release_all = {
            "assets": [
                {"name": f"mihomo-windows-amd64-{tag}.zip"},
                {"name": f"mihomo-windows-amd64-v1-{tag}.zip"},
                {"name": f"mihomo-windows-amd64-compatible-{tag}.zip"},
            ]
        }
        chosen = fetch_mihomo.select_asset(release_all, patterns, tag)
        self.assertEqual(chosen["name"], f"mihomo-windows-amd64-compatible-{tag}.zip")

        release_v1_fallback = {
            "assets": [
                {"name": f"mihomo-windows-amd64-{tag}.zip"},
                {"name": f"mihomo-windows-amd64-v1-{tag}.zip"},
            ]
        }
        chosen_fallback = fetch_mihomo.select_asset(release_v1_fallback, patterns, tag)
        self.assertEqual(chosen_fallback["name"], f"mihomo-windows-amd64-v1-{tag}.zip")

        release_v3_only = {
            "assets": [
                {"name": f"mihomo-windows-amd64-{tag}.zip"},
                {"name": f"mihomo-windows-amd64-v3-{tag}.zip"},
            ]
        }
        with self.assertRaises(RuntimeError):
            fetch_mihomo.select_asset(release_v3_only, patterns, tag)

    def test_is_existing_valid_checks_manifest_asset_patterns(self) -> None:
        patterns = [
            "mihomo-windows-amd64-compatible-{tag}.zip",
            "mihomo-windows-amd64-v1-{tag}.zip",
        ]
        with tempfile.TemporaryDirectory() as tmp:
            exe_path = Path(tmp) / "mihomo.exe"
            meta_path = Path(tmp) / ".mihomo-release.json"
            exe_path.write_bytes(b"MZfake-binary-content")
            exe_sha = fetch_mihomo.sha256_file(exe_path)

            with mock.patch.object(fetch_mihomo, "check_mihomo_version", return_value=(True, "Mihomo Meta v1.19.35")):
                meta_path.write_text(
                    json.dumps(
                        {
                            "tag": "v1.19.35",
                            "asset": "mihomo-windows-amd64-v1.19.35.zip",
                            "exe_sha256": exe_sha,
                        }
                    ),
                    encoding="utf-8",
                )
                self.assertFalse(fetch_mihomo.is_existing_valid(exe_path, meta_path, patterns))

                meta_path.write_text(
                    json.dumps(
                        {
                            "tag": "v1.19.35",
                            "asset": "mihomo-windows-amd64-compatible-v1.19.35.zip",
                            "exe_sha256": exe_sha,
                        }
                    ),
                    encoding="utf-8",
                )
                self.assertTrue(fetch_mihomo.is_existing_valid(exe_path, meta_path, patterns))


if __name__ == "__main__":
    unittest.main()
