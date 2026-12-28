#!/usr/bin/env python3
"""Validate stable frontmatter fields for a Douyin AI demand card."""

from __future__ import annotations

import re
import sys
from pathlib import Path


REQUIRED = {
    "id",
    "platform",
    "creator",
    "status",
    "demand_certainty",
    "group_evidence",
    "ai_fit",
    "showcase_fit",
    "decision",
    "last_updated",
}

ALLOWED = {
    "status": {"candidate", "validated-person", "validated-group", "archived"},
    "demand_certainty": {f"D{i}" for i in range(5)},
    "group_evidence": {f"B{i}" for i in range(4)},
    "ai_fit": {f"A{i}" for i in range(4)},
    "showcase_fit": {"high", "medium", "low"},
    "decision": {
        "internal-tool",
        "prototype",
        "product-candidate",
        "collect-evidence",
        "watch",
        "ignore",
    },
}


def parse_frontmatter(text: str) -> dict[str, str]:
    match = re.match(r"\A---\s*\n(.*?)\n---\s*(?:\n|\Z)", text, re.S)
    if not match:
        raise ValueError("missing YAML frontmatter delimited by ---")
    fields: dict[str, str] = {}
    for raw_line in match.group(1).splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        key, separator, value = line.partition(":")
        if not separator:
            raise ValueError(f"unsupported frontmatter line: {raw_line}")
        fields[key.strip()] = value.strip().strip('"').strip("'")
    return fields


def validate(path: Path) -> list[str]:
    errors: list[str] = []
    try:
        text = path.read_text(encoding="utf-8")
        fields = parse_frontmatter(text)
    except (OSError, UnicodeError, ValueError) as exc:
        return [str(exc)]

    missing = sorted(REQUIRED - fields.keys())
    if missing:
        errors.append("missing fields: " + ", ".join(missing))

    if fields.get("platform") != "douyin":
        errors.append("platform must be douyin")

    if "id" in fields and not re.fullmatch(r"DY-\d{8}-\d{3}", fields["id"]):
        errors.append("id must match DY-YYYYMMDD-001")

    if "last_updated" in fields and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", fields["last_updated"]):
        errors.append("last_updated must match YYYY-MM-DD")

    for key, allowed_values in ALLOWED.items():
        if key in fields and fields[key] not in allowed_values:
            errors.append(f"{key} must be one of: {', '.join(sorted(allowed_values))}")

    required_headings = ["## 一句话真实需求", "## 最强证据", "## 判断", "## 反证与未知", "## 来源"]
    for heading in required_headings:
        if heading not in text:
            errors.append(f"missing heading: {heading}")

    return errors


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: validate_demand_card.py CARD.md [CARD.md ...]", file=sys.stderr)
        return 2

    failed = False
    for raw_path in sys.argv[1:]:
        path = Path(raw_path)
        errors = validate(path)
        if errors:
            failed = True
            print(f"FAIL {path}")
            for error in errors:
                print(f"  - {error}")
        else:
            print(f"OK   {path}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
