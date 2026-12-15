#!/usr/bin/env python3
"""Principal Engineering CI & Pre-Commit Gate for icase.crm."""

from __future__ import annotations

import pathlib
import re
import subprocess
import sys

SKIP = {".git", "node_modules", ".next", "dist", "build", "coverage", "__pycache__"}
EXTS = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".css", ".html", ".sql", ".prisma", ".webmanifest"}

FLOAT_MONEY_JS = re.compile(
    r"parseFloat\s*\([^)]*(?:price|amount|total|cost|margin|buyout|balance|discount|payout)",
    re.IGNORECASE,
)
FLOAT_MONEY_SQL = re.compile(
    r"\b(?:price|amount|total|cost|margin|buyout|balance|discount|payout)\w*\s+(?:FLOAT\d*|REAL|DOUBLE\s+PRECISION)\b",
    re.IGNORECASE,
)
SECRET_KEY_RE = re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsk_live_[0-9a-zA-Z]{20,}\b")


def changed_files(root: pathlib.Path) -> set[str] | None:
    try:
        out = subprocess.check_output(
            ["git", "diff", "--name-only", "origin/main...HEAD"],
            cwd=str(root),
            stderr=subprocess.DEVNULL,
            text=True,
        )
        return {line.strip() for line in out.splitlines() if line.strip()}
    except Exception:
        return None


def main() -> int:
    strict_all = "--strict-all" in sys.argv
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    root = pathlib.Path(args[0] if args else ".").resolve()
    self_path = pathlib.Path(__file__).resolve()
    diff_set = None if strict_all else changed_files(root)

    errors: list[str] = []
    legacy_warnings: list[str] = []
    checked = 0

    for path in sorted(root.rglob("*")):
        if any(part in SKIP for part in path.parts) or not path.is_file():
            continue
        if path.resolve() == self_path or path.suffix.lower() not in EXTS:
            continue

        checked += 1
        rel = path.relative_to(root).as_posix()
        in_scope = True if diff_set is None or not diff_set else (rel in diff_set)

        raw = path.read_bytes()
        if b"\x00" in raw:
            errors.append(f"{rel}: NUL byte detected")
            continue
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            errors.append(f"{rel}: Invalid UTF-8 ({exc})")
            continue

        ext = path.suffix.lower()
        for idx, line in enumerate(text.splitlines(), start=1):
            if "\u00c2\u00a0" in line:
                errors.append(f"{rel}:{idx}: Mojibake encoding artifact detected")
            if SECRET_KEY_RE.search(line):
                errors.append(f"{rel}:{idx}: Hardcoded private/secret key detected")
            if ext in {".ts", ".tsx", ".js", ".jsx"} and FLOAT_MONEY_JS.search(line):
                msg = f"{rel}:{idx}: Unsafe parseFloat() on monetary variable"
                (errors if in_scope else legacy_warnings).append(msg)
            if ext == ".sql" and FLOAT_MONEY_SQL.search(line):
                msg = f"{rel}:{idx}: SQL floating-point column on monetary field"
                (errors if in_scope else legacy_warnings).append(msg)

        if ext == ".sql":
            for m in re.finditer(r"SECURITY\s+DEFINER", text, re.I):
                fn_starts = [c.start() for c in re.finditer(r"CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION", text[: m.start()], re.I)]
                seg = text[(fn_starts[-1] if fn_starts else max(0, m.start() - 2000)) : m.end() + 400]
                if not re.search(r"SET\s+search_path", seg, re.I):
                    line = text.count("\n", 0, m.start()) + 1
                    msg = f"{rel}:{line}: SECURITY DEFINER function missing SET search_path"
                    (errors if in_scope else legacy_warnings).append(msg)

    print(f"Principal Gate scanned {checked} files.")
    for warn in legacy_warnings[:15]:
        print(f"  [LEGACY-WARN] {warn}")
    if errors:
        for err in errors:
            print(f"  [FAIL] {err}")
        return 1
    print("PASS: Principal encoding, secret, SQL, and currency gates clean.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
