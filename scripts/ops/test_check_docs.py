#!/usr/bin/env python3
"""scripts/ops/check-docs.py 的单元测试。"""
from __future__ import annotations

import importlib.util
import io
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

MODULE_PATH = Path(__file__).resolve().parent / "check-docs.py"
SPEC = importlib.util.spec_from_file_location("check_docs", MODULE_PATH)
assert SPEC is not None and SPEC.loader is not None
check_docs = importlib.util.module_from_spec(SPEC)
sys.modules["check_docs"] = check_docs
SPEC.loader.exec_module(check_docs)

POLICY_TEMPLATE = """[docs]
root_allowed = ["README.md", "AGENTS.md", "DESIGN.md", "DOCS.md", "LESSONS.md", "CHANGELOG.md"]
docs_dir = "docs"
docs_max_files = 6
allow_globs = ["docs/changelogs/*.md"]
forbidden_name_regex = "((?<![A-Za-z])(summary|report|handoff|notes)(?![A-Za-z])|_v\\\\d+|总结|报告|交接)"

[scan]
ignore_dirs = ["node_modules", "dist", "build", "bin", "chrome", "data", "publish"]

[baseline]
files = ["DOCS.md", "DESIGN.md", "docs/ARCHITECTURE.md"]

[agents]
max_lines = 100

[lessons]
max_lines = 300
promote_after = 3

[architecture]
file = "docs/ARCHITECTURE.md"

[changelog]
dir = "docs/changelogs"
output = "CHANGELOG.md"

[volatile]
files = ["docs/ARCHITECTURE.md"]
words = ["目前", "已完成", "TODO"]

[secrets]
enabled = true
max_bytes = 1500000
allow_marker = "secret-scan: allow"
skip_paths = ["docs/changelogs/"]
"""


def write_file(root: Path, rel_path: str, content: str, newline: str = "\n") -> None:
    p = root / rel_path
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content, encoding="utf-8", newline=newline)


def make_clean_repo(root: Path) -> None:
    write_file(root, "docs.policy.toml", POLICY_TEMPLATE)
    write_file(root, "README.md", "# Demo\n")
    write_file(root, "AGENTS.md", "# AGENTS\n")
    write_file(root, "DESIGN.md", "# DESIGN\n")
    write_file(root, "DOCS.md", "# DOCS\n")
    write_file(
        root,
        "LESSONS.md",
        "# LESSONS\n\n| # | 主题 | 一句话 |\n|---|---|---|\n| 1 | 示例 | 一句话 |\n\n### 1. 示例\n\n- 原因：某原因\n- 证据：某提交\n- Seen：2026-12-01\n- 状态：active\n",
    )
    write_file(root, "tests/check_a.go", "package tests\n")
    write_file(
        root,
        "docs/ARCHITECTURE.md",
        "# ARCHITECTURE\n\n- I1：零 CDP。check: tests/check_a.go\n",
    )
    for ver, date in (("1.1.0", "2026-03-19"), ("1.9.8", "2026-11-24"), ("1.10.0", "2026-11-10"), ("1.12.1", "2026-12-12")):
        write_file(root, f"docs/changelogs/{ver}.md", f"## {ver} - {date}\n\n- 变更 {ver}\n")


class CheckDocsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "scripts" / "ops").mkdir(parents=True, exist_ok=True)
        shutil.copy2(MODULE_PATH, self.root / "scripts" / "ops" / "check-docs.py")
        make_clean_repo(self.root)
        buf = io.StringIO()
        with redirect_stdout(buf):
            rc_sync = check_docs.sync_changelog(self.root, check_docs.load_policy(self.root))
            rc_lock = check_docs.accept_baseline(self.root, check_docs.load_policy(self.root), "初始测试批准")
        self.assertEqual(rc_sync, 0)
        self.assertEqual(rc_lock, 0)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def _run(self) -> tuple[list[check_docs.Finding], list[str]]:
        return check_docs.run_checks(self.root, check_docs.load_policy(self.root))

    def test_clean_repo_passes(self) -> None:
        findings, notes = self._run()
        self.assertEqual(findings, [])
        self.assertIn("manual 0 条", notes[0])

    def test_semver_ordering_and_changelog_sync(self) -> None:
        cl = (self.root / "CHANGELOG.md").read_text(encoding="utf-8")
        positions = [cl.index(v) for v in ("## 1.12.1", "## 1.10.0", "## 1.9.8", "## 1.1.0")]
        self.assertEqual(positions, sorted(positions))

        write_file(self.root, "CHANGELOG.md", "# 手改坏了\n")
        findings, _ = self._run()
        self.assertTrue(any(f.code == "C4" and f.level == "BLOCK" for f in findings))

    def test_inventory_blocks_stray_and_process_docs(self) -> None:
        write_file(self.root, "SUMMARY.md", "# bad\n")
        write_file(self.root, "backend/notes_v2.md", "# bad\n")
        write_file(self.root, "backend/README.md", "# ok\n")
        findings, _ = self._run()
        c1_wheres = {f.where for f in findings if f.code == "C1"}
        self.assertIn("SUMMARY.md", c1_wheres)
        self.assertIn("backend/notes_v2.md", c1_wheres)
        self.assertNotIn("backend/README.md", c1_wheres)

    def test_baseline_lock_and_crlf_normalization(self) -> None:
        arch = self.root / "docs" / "ARCHITECTURE.md"
        original = arch.read_text(encoding="utf-8")
        write_file(self.root, "docs/ARCHITECTURE.md", original, newline="\r\n")
        findings, _ = self._run()
        self.assertEqual([f for f in findings if f.code == "C2"], [])

        write_file(self.root, "docs/ARCHITECTURE.md", original + "\n- I2：私自新增。check: manual\n")
        findings, _ = self._run()
        self.assertTrue(any(f.code == "C2" and f.where == "docs/ARCHITECTURE.md" for f in findings))

    def test_broken_markdown_link_blocks(self) -> None:
        write_file(self.root, "README.md", "[missing](docs/not-exists.md)\n")
        findings, _ = self._run()
        self.assertTrue(any(f.code == "C3" and f.level == "BLOCK" for f in findings))

    def test_invariant_check_path_blocks(self) -> None:
        write_file(
            self.root,
            "docs/ARCHITECTURE.md",
            "# ARCHITECTURE\n\n- I1：无检查。\n- I2：缺路径。check: tests/missing.go\n",
        )
        findings, _ = self._run()
        c5 = [f for f in findings if f.code == "C5"]
        self.assertEqual(len(c5), 2)

    def test_agents_limit_and_lessons_promotion(self) -> None:
        write_file(self.root, "AGENTS.md", "\n".join(["line"] * 101) + "\n")
        write_file(
            self.root,
            "LESSONS.md",
            "# LESSONS\n\n| # | 主题 | 一句话 |\n|---|---|---|\n| 1 | 反复踩坑 | 提示 |\n\n### 1. 反复踩坑\n\n- 原因：r\n- 证据：e\n- Seen：2026-12-01, 2026-12-02, 2026-12-03\n- 状态：active\n",
        )
        findings, _ = self._run()
        self.assertTrue(any(f.code == "C6" and f.level == "BLOCK" for f in findings))
        self.assertTrue(any(f.code == "C7" and "晋升" in f.message for f in findings))

    def test_volatile_and_secrets_checks(self) -> None:
        fake_token = "ghp_" + "1234567890abcdefghijklmnop"
        write_file(self.root, "docs/ARCHITECTURE.md", "# ARCHITECTURE\n\n目前存在待办 backend/a.go:12。\n")
        write_file(self.root, "config.yaml", f"github_token: {fake_token}\n")
        write_file(self.root, "safe.yaml", f"github_token: {fake_token} # secret-scan: allow\n")
        findings, _ = self._run()
        self.assertTrue(any(f.code == "C8" and f.level == "WARN" for f in findings))
        c8_blocks = [f for f in findings if f.code == "C8" and f.level == "BLOCK"]
        self.assertEqual(len(c8_blocks), 1)
        self.assertTrue(c8_blocks[0].where.startswith("config.yaml:"))

    def test_secrets_scans_untracked_files_in_git_repo(self) -> None:
        if shutil.which("git") is None:
            self.skipTest("git not available")
        fake_token = "ghp_" + "1234567890abcdefghijklmnop"
        subprocess.run(["git", "init"], cwd=self.root, check=True, capture_output=True)
        subprocess.run(["git", "add", "README.md"], cwd=self.root, check=True, capture_output=True)
        write_file(self.root, "untracked_secret.yaml", f"api_key: {fake_token}\n")
        findings, _ = self._run()
        c8_blocks = [f for f in findings if f.code == "C8" and f.level == "BLOCK"]
        self.assertTrue(any(f.where.startswith("untracked_secret.yaml:") for f in c8_blocks))


if __name__ == "__main__":
    unittest.main()
