"""Load the shared model thresholds from packages/contracts/model-params.yaml."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any


def _scalar(raw: str) -> Any:
    text = raw.strip().strip("'\"")
    if text in {"null", "~"}:
        return None
    if text.lower() == "true":
        return True
    if text.lower() == "false":
        return False
    try:
        return int(text)
    except ValueError:
        try:
            return float(text)
        except ValueError:
            return text


def _load(path: Path) -> dict[str, Any]:
    """Parse the mapping-only YAML used by model-params.yaml (no external dependency)."""
    root: dict[str, Any] = {}
    stack: list[tuple[int, dict[str, Any]]] = [(-1, root)]
    for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        text = line.split("#", 1)[0].rstrip()
        if not text.strip():
            continue
        indent = len(text) - len(text.lstrip(" "))
        key, sep, raw = text.strip().partition(":")
        if not sep or not key:
            raise ValueError(f"{path}:{lineno}: expected 'key: value'")
        while stack[-1][0] >= indent:
            stack.pop()
        parent = stack[-1][1]
        value = raw.strip()
        if value:
            parent[key] = _scalar(value)
        else:
            child: dict[str, Any] = {}
            parent[key] = child
            stack.append((indent, child))
    return root


DEFAULT_PATH = Path(__file__).resolve().parents[5] / "packages/contracts/model-params.yaml"
PARAMS = _load(Path(os.environ.get("HM_MODEL_PARAMS", DEFAULT_PATH)))


def get(path: str) -> Any:
    """Value at a dotted path, e.g. get("base.min_len")."""
    node: Any = PARAMS
    for part in path.split("."):
        node = node[part]
    return node
