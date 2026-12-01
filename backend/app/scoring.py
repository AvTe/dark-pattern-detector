"""Text scoring - must stay identical to the extension's JS implementation (CONTRACT 2.1)."""

from __future__ import annotations

import logging
import math
import re
from functools import lru_cache

log = logging.getLogger(__name__)

CATEGORIES: tuple[str, ...] = (
    "fake_urgency",
    "scarcity",
    "confirmshaming",
    "hidden_costs",
    "forced_action",
)
LABELS: tuple[str, ...] = CATEGORIES + ("none",)

_WS = re.compile(r"\s+")


def normalize_text(text: str) -> str:
    """Collapse whitespace runs to a single space and trim."""
    return _WS.sub(" ", text or "").strip()


@lru_cache(maxsize=4096)
def compile_pattern(pattern: str) -> re.Pattern[str] | None:
    try:
        # re.ASCII keeps word boundaries, digits and word chars ASCII-only, like JS RegExp without the u flag.
        return re.compile(pattern, re.IGNORECASE | re.ASCII)
    except re.error as exc:
        log.warning("Invalid rule pattern %r: %s", pattern, exc)
        return None


def rule_matches(rule: dict, normalized_text: str) -> bool:
    compiled = compile_pattern(str(rule.get("pattern", "")))
    return bool(compiled and compiled.search(normalized_text))


def round2(value: float) -> float:
    """Round half up to 2 decimals, same as JS Math.round(x * 100) / 100 for positive x."""
    return math.floor(value * 100 + 0.5) / 100


def score(text: str, ruleset: dict) -> dict[str, dict]:
    """Return {category: {"confidence": float, "rule_ids": [...]}} for categories >= threshold."""
    t = normalize_text(text)
    if not t:
        return {}
    threshold = float(ruleset.get("threshold", 0.5))
    matches: dict[str, list[dict]] = {}
    for rule in ruleset.get("rules", []):
        if not rule.get("enabled", True):
            continue
        category = rule.get("category")
        if category not in CATEGORIES:
            continue
        if rule_matches(rule, t):
            matches.setdefault(category, []).append(rule)

    result: dict[str, dict] = {}
    for category in CATEGORIES:
        hits = matches.get(category)
        if not hits:
            continue
        conf = max(float(r.get("weight", 0)) for r in hits) + 0.08 * (len(hits) - 1)
        conf = round2(min(conf, 0.99))
        if conf >= threshold:
            result[category] = {"confidence": conf, "rule_ids": [r.get("id") for r in hits]}
    return result


def predicted_categories(text: str, ruleset: dict) -> set[str]:
    return set(score(text, ruleset).keys())
