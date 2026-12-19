#!/usr/bin/env python3
"""文档治理检查与 Changelog 聚合工具。

仅使用 Python 标准库（要求 Python >= 3.11）。
默认执行全部检查，退出码：0 无阻断项；1 有阻断项；2 用法或配置错误。
"""
from __future__ import annotations

import sys

MIN_PYTHON = (3, 11)


def require_python(version_info, minimum=MIN_PYTHON) -> None:
    """版本不满足要求时给出明确中文提示并以 2 退出（必须在 import tomllib 之前）。"""
    if tuple(version_info[:2]) >= minimum:
        return
    have = ".".join(str(n) for n in version_info[:3])
    need = ".".join(str(n) for n in minimum)
    print(
        f"当前 Python {have}，本脚本需要 Python >= {need}（依赖标准库 tomllib）。请改用 python3 或 py -3.11 重试。",
        file=sys.stderr,
    )
    raise SystemExit(2)


require_python(sys.version_info)

import argparse
import fnmatch
import hashlib
import os
import re
import subprocess
import tomllib
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path, PurePosixPath
from urllib.parse import unquote

BLOCK, WARN = "BLOCK", "WARN"
POLICY_NAME = "docs.policy.toml"
LOCK_NAME = "baseline.lock"
LOG_NAME = "baseline.log"
SELF_REL = "scripts/ops/check-docs.py"
ALWAYS_LOCKED = (POLICY_NAME, SELF_REL)

REQUIRED_KEYS = {
    "docs": ("root_allowed", "docs_dir", "docs_max_files", "allow_globs", "forbidden_name_regex"),
    "scan": ("ignore_dirs",),
    "baseline": ("files",),
    "agents": ("max_lines",),
    "lessons": ("max_lines", "promote_after"),
    "architecture": ("file",),
    "changelog": ("dir", "output"),
    "volatile": ("files", "words"),
    "secrets": ("enabled", "max_bytes", "allow_marker", "skip_paths"),
}

FENCE = re.compile(r"^(```|~~~)")
HTML_COMMENT = re.compile(r"<!--.*?-->")
INLINE_CODE = re.compile(r"`([^`\n]+)`")
LINK = re.compile(r"\[[^\]]*\]\(([^)\s]+)[^)]*\)")
SCHEME = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")
PATHISH = re.compile(
    r"^(?:\.\./)?[\w.\-]+(?:/[\w.\-]+)+\.(?:py|md|toml|json|ts|tsx|js|mjs|cjs|go|yaml|yml|sh|bat|ps1|nsi|png)$"
)
RUNTIME_PREFIXES = ("data/", "chrome/", "build/", "packaging/output/", "dist/", "node_modules/")
SEMVER_RE = re.compile(r"^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$")
DEF_I = re.compile(r"^\s*(?:[-*+]\s+|#{1,6}\s+)?\**(I\d+)\**\s*[:：]")
CHECK_TAG = re.compile(r"check\s*[:：]\s*`?([^\s`]+)`?", re.I)
LESSON_INDEX_ROW = re.compile(r"^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*[^|]+?\s*\|\s*$")
LESSON_SECTION = re.compile(r"^###\s+(\d+)\.\s+(.+?)\s*$")
LESSON_FIELD = re.compile(r"^\s*[-*]\s*(原因|证据|Seen|状态)\s*[:：]\s*(.*)$", re.I)
DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
LINEREF = re.compile(r"[\w/\-]+\.(?:py|js|ts|tsx|go|rs|java|md|toml|json|sh|bat|ps1):\d+")

BINARY_SUFFIXES = {
    ".exe", ".dll", ".so", ".dylib", ".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp",
    ".woff", ".woff2", ".ttf", ".zip", ".7z", ".tar", ".gz", ".pdf", ".db", ".sqlite",
    ".bin", ".dat", ".icns",
}
CONFIG_DOC_SUFFIXES = {".yaml", ".yml", ".toml", ".json", ".env", ".ini", ".conf", ".md", ".txt"}
HIGH_RISK_PREFIXES = (
    re.compile(r"\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
)
CREDENTIAL_ASSIGN = re.compile(
    r"""(?:^|[\s,{])["']?(?:password|passwd|secret|token|api_key|apikey|access_key|secret_key)["']?\s*[:=]\s*(?P<val>[^\s,#;]+)""",
    re.I,
)
PLACEHOLDER_WORDS = (
    "replace", "example", "dummy", "changeme", "your_", "xxx", "placeholder", "masked", "脱敏",
)
CHANGELOG_HEADER = (
    "<!-- auto-generated: scripts/ops/check-docs.py --sync-changelog -->\n"
    "<!-- 请勿直接编辑本文件；新增版本请新建 docs/changelogs/<版本号>.md 并运行同步命令 -->\n\n"
    "# Changelog\n\n"
    "> 新版本更新日志请新增到 `docs/changelogs/<版本号>.md`（文件名即版本号，如 `1.12.1.md`），发布工作流会直接读取该文件；本文件由脚本聚合生成。\n"
)


@dataclass(frozen=True)
class Finding:
    level: str
    code: str
    where: str
    message: str


def die(message: str) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(2)


def load_policy(root: Path) -> dict:
    path = root / POLICY_NAME
    if not path.is_file():
        die(f"配置错误：找不到 {path}")
    try:
        with path.open("rb") as f:
            policy = tomllib.load(f)
    except tomllib.TOMLDecodeError as e:
        die(f"配置错误：{path} 解析失败：{e}")
    missing = [
        f"[{section}].{key}"
        for section, keys in REQUIRED_KEYS.items()
        for key in keys
        if key not in policy.get(section, {})
    ]
    if missing:
        die(f"配置错误：{POLICY_NAME} 缺少 " + ", ".join(missing))
    return policy


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8-sig", errors="replace").replace("\r\n", "\n")


def normalize_for_hash(text: str) -> str:
    body = "\n".join(line.rstrip() for line in text.split("\n")).rstrip("\n")
    return body + "\n" if body else ""


def prose_lines(text: str) -> list[tuple[int, str]]:
    out: list[tuple[int, str]] = []
    in_fence: str | None = None
    in_comment = False
    for no, line in enumerate(text.split("\n"), 1):
        if in_fence:
            if line.strip().startswith(in_fence):
                in_fence = None
            continue
        if in_comment:
            if "-->" not in line:
                continue
            line = line.split("-->", 1)[1]
            in_comment = False
        line = HTML_COMMENT.sub("", line)
        if "<!--" in line:
            line = line.split("<!--", 1)[0]
            in_comment = True
        m = FENCE.match(line.strip())
        if m:
            in_fence = m.group(1)
            continue
        out.append((no, line))
    return out


def walk_files(root: Path, ignore_dirs: set[str]):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in ignore_dirs)
        for name in sorted(filenames):
            yield Path(dirpath) / name


def rel(root: Path, path: Path) -> str:
    return path.relative_to(root).as_posix()


def md_files(root: Path, policy: dict) -> list[str]:
    ignore = set(policy["scan"]["ignore_dirs"])
    return [rel(root, p) for p in walk_files(root, ignore) if p.suffix.lower() == ".md"]


def check_inventory(policy: dict, mds: list[str]) -> list[Finding]:
    docs = policy["docs"]
    root_allowed = set(docs["root_allowed"])
    forbidden = re.compile(docs["forbidden_name_regex"], re.I)
    docs_dir = docs["docs_dir"]
    out: list[Finding] = []
    docs_count = 0
    for path in mds:
        if any(fnmatch.fnmatchcase(path, g) for g in docs["allow_globs"]):
            continue
        parts = path.split("/")
        if parts[-1].lower() == "readme.md":
            continue
        if forbidden.search(PurePosixPath(path).stem):
            out.append(Finding(BLOCK, "C1", path, "文件名属于过程产物（总结、报告、交接、版本副本等），不允许入库。请更新已有文档。"))
        elif len(parts) == 1:
            if path not in root_allowed:
                out.append(Finding(BLOCK, "C1", path, "不在根目录文档白名单内。请并入已有文档或更新 docs.policy.toml。"))
        elif parts[0] == docs_dir:
            docs_count += 1
        else:
            out.append(Finding(BLOCK, "C1", path, f"文档只允许在根目录白名单或 {docs_dir}/ 下（各目录 README.md 除外）。"))
    if docs_count > docs["docs_max_files"]:
        out.append(Finding(BLOCK, "C1", f"{docs_dir}/", f"文档 {docs_count} 份，超过配额 {docs['docs_max_files']}。请先合并或删除。"))
    return out


def locked_files(policy: dict) -> list[str]:
    return list(dict.fromkeys([*policy["baseline"]["files"], *ALWAYS_LOCKED]))


def file_hash(path: Path) -> str:
    return hashlib.sha256(normalize_for_hash(read_text(path)).encode("utf-8")).hexdigest()


def read_lock(root: Path) -> dict[str, str] | None:
    path = root / LOCK_NAME
    if not path.is_file():
        return None
    entries: dict[str, str] = {}
    for line in read_text(path).split("\n"):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        digest, _, name = line.partition("  ")
        entries[name.strip()] = digest
    return entries


def baseline_status(root: Path, policy: dict) -> tuple[bool, list[str], list[str], list[str]]:
    lock = read_lock(root)
    changed: list[str] = []
    new: list[str] = []
    deleted: list[str] = []
    for name in locked_files(policy):
        exists = (root / name).is_file()
        locked = lock.get(name) if lock is not None else None
        if exists and locked is None:
            new.append(name)
        elif exists and file_hash(root / name) != locked:
            changed.append(name)
        elif not exists and locked is not None:
            deleted.append(name)
    return lock is not None, changed, new, deleted


def write_lock(root: Path, policy: dict) -> None:
    lines = sorted(
        (f"{file_hash(root / n)}  {n}" for n in locked_files(policy) if (root / n).is_file()),
        key=lambda s: s.split("  ", 1)[1],
    )
    header = "# baseline.lock：由 scripts/ops/check-docs.py --accept-baseline --reason 生成，不要手工编辑。\n"
    (root / LOCK_NAME).write_text(header + "\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def check_baseline(root: Path, policy: dict) -> list[Finding]:
    has_lock, changed, new, deleted = baseline_status(root, policy)
    approve = "这是基准文件，改动需要用户批准：批准后再改，并用 --accept-baseline --reason 登记。"
    if not has_lock:
        return [Finding(BLOCK, "C2", LOCK_NAME, "尚未建立基准锁。请用户批准后运行 python scripts/ops/check-docs.py --accept-baseline --reason \"...\"。")]
    out = [Finding(BLOCK, "C2", n, f"基准文件已被修改。{approve}") for n in changed]
    out += [Finding(BLOCK, "C2", n, f"基准文件未登记到 {LOCK_NAME}。{approve}") for n in new]
    out += [Finding(BLOCK, "C2", n, f"基准文件已被删除。{approve}") for n in deleted]
    return out


def check_links(root: Path, policy: dict, mds: list[str]) -> list[Finding]:
    out: list[Finding] = []
    cl_dir = policy["changelog"]["dir"].rstrip("/") + "/"
    for path in mds:
        if path.startswith(cl_dir):
            continue
        base = (root / path).parent
        for no, line in prose_lines(read_text(root / path)):
            for m in LINK.finditer(INLINE_CODE.sub("", line)):
                target = m.group(1).strip("<>")
                if SCHEME.match(target) or target.startswith("#"):
                    continue
                clean = unquote(re.split(r"[#?]", target, maxsplit=1)[0])
                if not clean:
                    continue
                dest = root / clean.lstrip("/") if clean.startswith("/") else base / clean
                if not dest.exists():
                    out.append(Finding(BLOCK, "C3", f"{path}:{no}", f"链接目标不存在：{target}。修正链接或补全目标文件。"))
            for m in INLINE_CODE.finditer(line):
                token = m.group(1).strip().replace("\\", "/")
                if any(ch in token for ch in "<>*{}$ "):
                    continue
                if token.startswith(RUNTIME_PREFIXES):
                    continue
                if PATHISH.match(token):
                    if not (root / token).exists() and not (base / token).exists():
                        out.append(Finding(WARN, "C3", f"{path}:{no}", f"引用的路径不存在：{token}。确认文档是否过时。"))
    return out


def semver_sort_key(stem: str) -> tuple[int, int, int, int, tuple]:
    m = SEMVER_RE.match(stem)
    if not m:
        return (0, 0, 0, 0, ())
    major, minor, patch = int(m.group(1)), int(m.group(2)), int(m.group(3))
    pre = m.group(4)
    if pre is None:
        return (major, minor, patch, 1, ())
    pre_parts = tuple((0, int(p)) if p.isdigit() else (1, p) for p in pre.split("."))
    return (major, minor, patch, 0, pre_parts)


def collect_changelog_entries(root: Path, policy: dict) -> tuple[list[tuple[str, Path, str]], list[Finding]]:
    cdir = root / policy["changelog"]["dir"]
    findings: list[Finding] = []
    if not cdir.is_dir():
        return [], [Finding(BLOCK, "C4", policy["changelog"]["dir"], "缺少变更日志目录。")]
    files = sorted(cdir.glob("*.md"), key=lambda p: semver_sort_key(p.stem), reverse=True)
    if not files:
        return [], [Finding(BLOCK, "C4", policy["changelog"]["dir"], "变更日志目录为空。")]
    entries: list[tuple[str, Path, str]] = []
    for p in files:
        stem = p.stem
        rel_p = rel(root, p)
        if not SEMVER_RE.match(stem):
            findings.append(Finding(BLOCK, "C4", rel_p, f"文件名 '{p.name}' 不符合 SemVer（如 1.12.1.md）。"))
            continue
        text = read_text(p).strip()
        non_empty = [ln.strip() for ln in text.split("\n") if ln.strip()]
        if not non_empty:
            findings.append(Finding(BLOCK, "C4", rel_p, "变更日志内容为空。"))
            continue
        head_re = re.compile(rf"^##\s+{re.escape(stem)}\s+-\s+\d{{4}}-\d{{2}}-\d{{2}}$")
        if not head_re.match(non_empty[0]):
            findings.append(Finding(BLOCK, "C4", rel_p, f"首行必须符合 `## {stem} - YYYY-MM-DD`，当前为：{non_empty[0]}"))
        entries.append((stem, p, text))
    return entries, findings


def render_changelog(entries: list[tuple[str, Path, str]]) -> str:
    sections = [body for _, _, body in entries]
    return CHANGELOG_HEADER + "\n" + "\n\n".join(sections) + "\n"


def sync_changelog(root: Path, policy: dict) -> int:
    entries, findings = collect_changelog_entries(root, policy)
    if findings:
        for f in findings:
            print(f"[{f.level}] {f.code} {f.where}: {f.message}", file=sys.stderr)
        return 1
    out_path = root / policy["changelog"]["output"]
    out_path.write_text(render_changelog(entries), encoding="utf-8", newline="\n")
    print(f"已从 {policy['changelog']['dir']} 聚合 {len(entries)} 个版本到 {policy['changelog']['output']}。")
    return 0


def check_changelog(root: Path, policy: dict) -> list[Finding]:
    entries, findings = collect_changelog_entries(root, policy)
    if findings:
        return findings
    out_rel = policy["changelog"]["output"]
    out_path = root / out_rel
    expected = normalize_for_hash(render_changelog(entries))
    if not out_path.is_file():
        return [Finding(BLOCK, "C4", out_rel, "缺少聚合 CHANGELOG.md。请运行 python scripts/ops/check-docs.py --sync-changelog。")]
    actual = normalize_for_hash(read_text(out_path))
    if actual != expected:
        return [Finding(BLOCK, "C4", out_rel, "CHANGELOG.md 与 docs/changelogs/*.md 不一致。请勿手改，运行 python scripts/ops/check-docs.py --sync-changelog 同步。")]
    return []


def check_invariants(root: Path, policy: dict) -> tuple[list[Finding], int, int]:
    arch_rel = policy["architecture"]["file"]
    path = root / arch_rel
    if not path.is_file():
        return [Finding(BLOCK, "C5", arch_rel, "缺少架构基准文档。")], 0, 0
    out: list[Finding] = []
    seen: set[str] = set()
    manual = 0
    for no, line in prose_lines(read_text(path)):
        m = DEF_I.match(line)
        if not m:
            continue
        iid, where = m.group(1), f"{arch_rel}:{no}"
        if iid in seen:
            out.append(Finding(BLOCK, "C5", where, f"不变量 {iid} 重复定义，ID 不得复用。"))
            continue
        seen.add(iid)
        tag = CHECK_TAG.search(line)
        if not tag:
            out.append(Finding(BLOCK, "C5", where, f"不变量 {iid} 缺少 check: 标记。写测试/脚本路径或 check: manual。"))
            continue
        value = tag.group(1).rstrip(".,;，。；")
        if value.lower() == "manual":
            manual += 1
        elif not (root / value.split("::")[0]).exists():
            out.append(Finding(BLOCK, "C5", where, f"不变量 {iid} 的 check 路径不存在：{value}。"))
    return out, len(seen), manual


def check_agents(root: Path, policy: dict) -> list[Finding]:
    path = root / "AGENTS.md"
    if not path.is_file():
        return []
    count, limit = len(read_text(path).splitlines()), policy["agents"]["max_lines"]
    if count > limit:
        return [Finding(BLOCK, "C6", "AGENTS.md", f"{count} 行，超过上限 {limit}。请精简或将细节下沉至文档。")]
    return []


def check_lessons(root: Path, policy: dict) -> list[Finding]:
    path = root / "LESSONS.md"
    if not path.is_file():
        return []
    cfg = policy["lessons"]
    text = read_text(path)
    out: list[Finding] = []
    count = len(text.splitlines())
    if count > cfg["max_lines"]:
        out.append(Finding(BLOCK, "C7", "LESSONS.md", f"{count} 行，超过上限 {cfg['max_lines']}。先晋升或删除旧条目，再新增。"))
    index_ids: list[str] = []
    sections: list[tuple[int, str, str, dict[str, str]]] = []
    for no, line in prose_lines(text):
        idx_m = LESSON_INDEX_ROW.match(line)
        if idx_m:
            index_ids.append(idx_m.group(1))
            continue
        head = LESSON_SECTION.match(line)
        if head:
            sections.append((no, head.group(1), head.group(2), {}))
            continue
        field = LESSON_FIELD.match(line)
        if field and sections:
            sections[-1][3][field.group(1).lower()] = field.group(2)
    section_ids = [sid for _, sid, _, _ in sections]
    if index_ids != section_ids:
        out.append(Finding(WARN, "C7", "LESSONS.md", f"顶部索引编号 {index_ids} 与正文条目编号 {section_ids} 不一致。"))
    for no, sid, title, fields in sections:
        where = f"LESSONS.md:{no}"
        for need in ("原因", "证据", "seen", "状态"):
            if need not in fields:
                label = "Seen" if need == "seen" else need
                out.append(Finding(WARN, "C7", where, f"「{sid}. {title}」缺少「{label}」字段。"))
        dates = set(DATE_RE.findall(fields.get("seen", "")))
        if "seen" in fields and not dates:
            out.append(Finding(WARN, "C7", where, f"「{sid}. {title}」的 Seen 缺少 YYYY-MM-DD 日期。"))
        promoted = "promoted" in fields.get("状态", "").lower()
        if len(dates) >= cfg["promote_after"] and not promoted:
            out.append(Finding(WARN, "C7", where, f"「{sid}. {title}」已在 {len(dates)} 个不同日期出现，应晋升为 AGENTS.md 规则或检查脚本，并标 promoted。"))
    return out


def check_volatile(root: Path, policy: dict) -> list[Finding]:
    out: list[Finding] = []
    words = policy["volatile"]["words"]
    for name in policy["volatile"]["files"]:
        if not (root / name).is_file():
            continue
        for no, line in prose_lines(read_text(root / name)):
            reasons = []
            if LINEREF.search(line):
                reasons.append("行号引用")
            reasons += [f"状态词「{w}」" for w in words if w in line]
            if reasons:
                out.append(Finding(WARN, "C8", f"{name}:{no}", "基准文档里的易腐内容：" + "、".join(reasons) + "。"))
    return out


def list_scan_files(root: Path, policy: dict) -> list[Path]:
    ignore = set(policy["scan"]["ignore_dirs"])
    try:
        proc = subprocess.run(
            ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
            cwd=root,
            capture_output=True,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout:
            out: list[Path] = []
            seen: set[Path] = set()
            for raw in proc.stdout.decode("utf-8", errors="replace").split("\0"):
                if not raw:
                    continue
                parts = raw.split("/")
                if any(part in ignore for part in parts[:-1]):
                    continue
                p = root / raw
                if p not in seen and p.is_file():
                    seen.add(p)
                    out.append(p)
            return out
    except OSError:
        pass
    return [p for p in walk_files(root, ignore) if p.is_file()]


def _is_placeholder(val: str) -> bool:
    stripped = val.strip().strip("\"'`,;")
    if not stripped or stripped in ("null", "nil", "none", "true", "false", "{}", "[]", "-"):
        return True
    if stripped.startswith(("${", "$env:", "{{", "<", "http://", "https://")):
        return True
    low = stripped.lower()
    return any(w in low for w in PLACEHOLDER_WORDS)


def check_secrets(root: Path, policy: dict) -> list[Finding]:
    cfg = policy["secrets"]
    if not cfg.get("enabled", True):
        return []
    max_bytes = int(cfg["max_bytes"])
    allow_marker = cfg["allow_marker"]
    skip_paths = tuple(cfg["skip_paths"])
    out: list[Finding] = []
    for path in list_scan_files(root, policy):
        if path.suffix.lower() in BINARY_SUFFIXES:
            continue
        rel_p = rel(root, path)
        if any(rel_p.startswith(sp) for sp in skip_paths):
            continue
        try:
            if path.stat().st_size > max_bytes:
                continue
            text = read_text(path)
        except OSError:
            continue
        is_cfg_doc = path.suffix.lower() in CONFIG_DOC_SUFFIXES
        for no, line in enumerate(text.split("\n"), 1):
            if allow_marker in line:
                continue
            low = line.lower()
            if any(w in low for w in PLACEHOLDER_WORDS):
                continue
            for pat in HIGH_RISK_PREFIXES:
                if pat.search(line):
                    out.append(Finding(BLOCK, "C8", f"{rel_p}:{no}", "疑似明文高危凭据前缀。真实密钥请立即移除并轮换，示例行尾加 secret-scan: allow。"))
                    break
            else:
                if is_cfg_doc:
                    m = CREDENTIAL_ASSIGN.search(line)
                    if m and not _is_placeholder(m.group("val")):
                        out.append(Finding(BLOCK, "C8", f"{rel_p}:{no}", "配置或文档中疑似存在明文凭据字面量。如为占位示例，请换占位符或行尾加 secret-scan: allow。"))
    return out


def run_checks(root: Path, policy: dict | None = None) -> tuple[list[Finding], list[str]]:
    policy = policy or load_policy(root)
    mds = md_files(root, policy)
    invariants, total, manual = check_invariants(root, policy)
    findings = [
        *check_inventory(policy, mds),
        *check_baseline(root, policy),
        *check_links(root, policy, mds),
        *check_changelog(root, policy),
        *invariants,
        *check_agents(root, policy),
        *check_lessons(root, policy),
        *check_volatile(root, policy),
        *check_secrets(root, policy),
    ]
    notes = []
    if total:
        notes.append(f"不变量 {total} 条，其中 manual {manual} 条（{manual * 100 // total}%）。")
    return findings, notes


def append_log(root: Path, entries: list[tuple[str, str, str]], reason: str) -> None:
    changes = "; ".join(f"{name} {old}->{new}" for name, old, new in entries)
    stamp = datetime.now().astimezone().isoformat(timespec="seconds")
    line = f"{stamp} | {changes} | {reason}\n"
    with (root / LOG_NAME).open("a", encoding="utf-8", newline="\n") as f:
        f.write(line)


def accept_baseline(root: Path, policy: dict, reason: str) -> int:
    reason = " ".join(reason.split())
    if not reason:
        print(f"拒绝：必须用 --reason 写明原因并引用用户当轮批准。未写入 {LOCK_NAME}。", file=sys.stderr)
        return 2
    has_lock, changed, new, deleted = baseline_status(root, policy)
    if has_lock and not (changed or new or deleted):
        print("基准无变更。")
        return 0
    old_lock = read_lock(root) or {}
    entries: list[tuple[str, str, str]] = []
    for label, items in (("已修改", changed), ("新增", new), ("已删除", deleted)):
        for name in items:
            old = old_lock.get(name, "-")[:8]
            new_hash = file_hash(root / name)[:8] if (root / name).is_file() else "-"
            entries.append((name, old, new_hash))
            print(f"  {label}: {name}")
    write_lock(root, policy)
    append_log(root, entries, reason)
    print(f"已写入 {LOCK_NAME}，并追加 {LOG_NAME}。")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="文档治理检查与 Changelog 聚合工具。")
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parent.parent.parent,
        help="项目根目录（默认向上三级）",
    )
    parser.add_argument("--sync-changelog", action="store_true", help="按 docs/changelogs/*.md 重新生成 CHANGELOG.md")
    parser.add_argument("--accept-baseline", action="store_true", help="登记基准变更（需配合 --reason）")
    parser.add_argument("--reason", default="", help="基准变更批准原因")
    args = parser.parse_args(argv)

    if args.reason and not args.accept_baseline:
        die("用法错误：--reason 只能与 --accept-baseline 一起使用。")
    if args.sync_changelog and args.accept_baseline:
        die("用法错误：--sync-changelog 与 --accept-baseline 不能同时使用。")

    root = args.root.resolve()
    policy = load_policy(root)
    if args.sync_changelog:
        return sync_changelog(root, policy)
    if args.accept_baseline:
        return accept_baseline(root, policy, args.reason)

    findings, notes = run_checks(root, policy)
    for f in sorted(findings, key=lambda x: (x.level != BLOCK, x.code, x.where)):
        print(f"[{f.level}] {f.code} {f.where}: {f.message}")
    for note in notes:
        print(f"[INFO] {note}")
    blocks = sum(f.level == BLOCK for f in findings)
    print(f"BLOCK {blocks} / WARN {len(findings) - blocks}")
    if blocks:
        print(f"修复阻断项后重跑。不要通过修改 {POLICY_NAME}、{SELF_REL} 或 {LOCK_NAME} 来绕过检查。")
        return 1
    return 0


if __name__ == "__main__":
    for _stream in (sys.stdout, sys.stderr):
        _stream.reconfigure(encoding="utf-8")
    raise SystemExit(main())
