#!/usr/bin/env python3
"""Pre-push allowlist and privacy/secret audit gate for public repo exports.

Usage:
  # Audit a sanitized public staging directory before git push (strict mode, default):
  python3 scripts/audit-public-export.py /path/to/staged-public-repo

  # Audit the local working workspace (allows local D1 database_id in worker/wrangler.toml as WARN):
  python3 scripts/audit-public-export.py --local .
"""

import argparse
import os
import re
import sys
from pathlib import Path

# Strict public repository allowlist (relative POSIX paths / prefixes)
ALLOWED_EXACT_FILES = {
    ".gitignore",
    "LICENSE",
    "PRIVACY.md",
    "README.md",
    "README_ZH.md",
    "STORE_LISTING.md",
    "scripts/sync-content.py",
    "scripts/audit-public-export.py",
    "worker/README.md",
    "worker/schema.sql",
    "worker/src/index.js",
    "worker/wrangler.toml",
}

ALLOWED_PREFIXES = (
    "extension/",
)

# Directories/files that MUST NEVER enter a public export
FORBIDDEN_PREFIXES = (
    "docs/",
    "dist/",
)

FORBIDDEN_DIR_NAMES = {
    ".wrangler",
    "node_modules",
    "__pycache__",
}

FORBIDDEN_BASENAMES = {
    "HANDOFF.md",
    "MEMORY.md",
    ".dev.vars",
    ".env",
    ".DS_Store",
}

BINARY_EXTS = {
    ".png", ".jpg", ".jpeg", ".webp", ".ico", ".gif", ".woff", ".woff2", ".pdf", ".zip",
}

# Sensitive patterns (name, regex, severity_in_strict_mode)
PATTERNS = [
    ("LOCAL_PATH_MAC_WIN", re.compile(r"(?:/Users/[A-Za-z0-9._-]+|[A-Z]:\\Users\\[A-Za-z0-9._-]+)", re.I), "CRITICAL"),
    ("LOCAL_CLOUD_DRIVE", re.compile(r"我的云端硬盘|Google Drive", re.I), "CRITICAL"),
    ("MAC_USERNAME", re.compile(r"(?<![A-Za-z0-9_-])thrones(?![0-9A-Za-z_-])", re.I), "CRITICAL"),
    ("INTERNAL_WORKFLOW", re.compile(r"HANDOFF\.md|MEMORY\.md|ProgressBridge|agent-bridge|WorkBuddy|Antigravity", re.I), "CRITICAL"),
    ("GEMINI_API_KEY", re.compile(r"AIza[0-9A-Za-z\-_]{20,}"), "CRITICAL"),
    ("OPENAI_OR_DS_KEY", re.compile(r"sk-[0-9A-Za-z]{16,}"), "CRITICAL"),
    ("GITHUB_TOKEN", re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}"), "CRITICAL"),
    ("CLOUDFLARE_TOKEN", re.compile(r"CLOUDFLARE_API_TOKEN\s*[:=]\s*['\"]?[A-Za-z0-9_\-]{16,}"), "CRITICAL"),
    ("REAL_PRO_LICENSE", re.compile(r"\bPRO-(?!XXXX)[A-Z0-9]{2,}(?:-[A-Z0-9]{2,})+\b"), "CRITICAL"),
    ("PERSONAL_EMAIL", re.compile(r"[A-Za-z0-9._%+-]+@(?!example\.com|users\.noreply\.github\.com)[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "HIGH"),
    ("UUID_OR_D1_ID", re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.I), "HIGH"),
    (
        "REAL_WORKER_SUBDOMAIN",
        re.compile(
            r"\b[A-Za-z0-9-]+\.(?!your-subdomain\.|example\.|your-account\.|placeholder\.|replace-me\.)[A-Za-z0-9-]+\.workers\.dev\b",
            re.I,
        ),
        "HIGH",
    ),
]


def is_allowlisted(rel_posix: str) -> bool:
    if rel_posix in ALLOWED_EXACT_FILES:
        return True
    return any(rel_posix.startswith(p) for p in ALLOWED_PREFIXES)


def is_forbidden(rel_posix: str, basename: str) -> bool:
    parts = Path(rel_posix).parts
    if any(p in FORBIDDEN_DIR_NAMES for p in parts[:-1]):
        return True
    if basename in FORBIDDEN_BASENAMES or basename.endswith(".bak") or basename.startswith(".env."):
        return True
    return any(rel_posix.startswith(p) for p in FORBIDDEN_PREFIXES)


def redact_match(val: str) -> str:
    if len(val) > 12:
        return f"{val[:6]}...{val[-3:]}"
    return val


def audit_directory(root: Path, local_mode: bool) -> int:
    errors = []
    warnings = []
    scanned_files = 0

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d != ".git")
        for fn in sorted(filenames):
            fp = Path(dirpath) / fn
            rel_posix = fp.relative_to(root).as_posix()

            # 1. Forbidden file/dir check
            if is_forbidden(rel_posix, fn):
                if local_mode:
                    continue
                errors.append(f"[FORBIDDEN_PATH] {rel_posix} must NEVER be included in public export")
                continue

            # 2. Strict allowlist check
            if not is_allowlisted(rel_posix):
                msg = f"[NOT_ALLOWLISTED] {rel_posix} is outside the public repo allowlist"
                if local_mode:
                    warnings.append(msg)
                else:
                    errors.append(msg)
                continue

            # Skip self pattern definitions when scanning this audit script itself
            if rel_posix == "scripts/audit-public-export.py":
                scanned_files += 1
                continue

            if fp.suffix.lower() in BINARY_EXTS:
                scanned_files += 1
                continue

            scanned_files += 1
            try:
                text = fp.read_text(encoding="utf-8", errors="ignore")
            except Exception as exc:
                errors.append(f"[READ_ERROR] {rel_posix}: {exc}")
                continue

            for lineno, line in enumerate(text.splitlines(), 1):
                for pname, pat, sev in PATTERNS:
                    for m in pat.finditer(line):
                        val = m.group(0)
                        if rel_posix == ".gitignore" and pname == "INTERNAL_WORKFLOW" and val in ("HANDOFF.md", "MEMORY.md"):
                            continue
                        if pname == "UUID_OR_D1_ID" and local_mode and rel_posix == "worker/wrangler.toml":
                            warnings.append(
                                f"[LOCAL_ONLY_D1_ID] {rel_posix}:L{lineno} ({redact_match(val)}) — must sanitize before public push"
                            )
                            continue
                        if pname == "REAL_WORKER_SUBDOMAIN" and local_mode:
                            warnings.append(
                                f"[LOCAL_ONLY_WORKER_SUBDOMAIN] {rel_posix}:L{lineno} ({redact_match(val)}) — must sanitize to your-subdomain.workers.dev before public push"
                            )
                            continue
                        errors.append(
                            f"[{sev}:{pname}] {rel_posix}:L{lineno} -> {redact_match(val)}"
                        )

    print(f"Audit root: {root}")
    print(f"Mode: {'LOCAL (workspace check)' if local_mode else 'STRICT PUBLIC (pre-push gate)'}")
    print(f"Allowlisted files scanned: {scanned_files}")

    if warnings:
        print(f"\nWarnings ({len(warnings)}):")
        for w in warnings:
            print(f"  WARN  {w}")

    if errors:
        print(f"\nFAIL — Violations found ({len(errors)}):")
        for e in errors:
            print(f"  ERROR {e}")
        return 1

    print("\nPASS — 0 privacy/secret/allowlist violations.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Pre-push public allowlist & privacy audit gate.")
    parser.add_argument("target", nargs="?", default=".", help="Target directory to audit (default: current dir)")
    parser.add_argument(
        "--local",
        action="store_true",
        help="Local workspace mode (skips gitignored dirs and downgrades local wrangler.toml D1 ID to WARN)",
    )
    args = parser.parse_args()
    root = Path(args.target).resolve()
    if not root.is_dir():
        print(f"ERROR: Target directory does not exist: {root}", file=sys.stderr)
        return 2
    return audit_directory(root, local_mode=args.local)


if __name__ == "__main__":
    sys.exit(main())
