"""Ruleset improvement pipeline (CONTRACT section 5) and evaluation (section 6)."""

from __future__ import annotations

import copy
import hashlib
import re
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import DatasetEntry, Evaluation, Ruleset
from .scoring import CATEGORIES, compile_pattern, normalize_text, predicted_categories, rule_matches

MINED_RULE_WEIGHT = 0.75
MIN_WEIGHT = 0.3
MAX_WEIGHT = 0.95
MINED_MAX_CHARS = 80

CATEGORY_LABELS = {
    "fake_urgency": "Fake Urgency",
    "scarcity": "Scarcity",
    "confirmshaming": "Confirmshaming",
    "hidden_costs": "Hidden Costs",
    "forced_action": "Forced Action",
}


@dataclass
class Example:
    text: str  # normalized
    label: str
    source: str
    feedback_id: str | None


# ---------------------------------------------------------------- evaluation


def _ratio(num: int, den: int) -> float:
    return num / den if den else 0.0


def compute_metrics(ruleset_doc: dict, examples: list[Example]) -> dict:
    counts = {c: {"tp": 0, "fp": 0, "fn": 0} for c in CATEGORIES}
    for ex in examples:
        predicted = predicted_categories(ex.text, ruleset_doc)
        for c in CATEGORIES:
            if c in predicted and ex.label == c:
                counts[c]["tp"] += 1
            elif c in predicted:
                counts[c]["fp"] += 1
            elif ex.label == c:
                counts[c]["fn"] += 1

    metrics: dict[str, dict] = {}
    for c, k in counts.items():
        p = _ratio(k["tp"], k["tp"] + k["fp"])
        r = _ratio(k["tp"], k["tp"] + k["fn"])
        f1 = _ratio(2 * p * r, p + r) if (p + r) else 0.0
        metrics[c] = {**k, "precision": round(p, 4), "recall": round(r, 4), "f1": round(f1, 4)}

    n = len(CATEGORIES)
    return {
        "dataset_size": len(examples),
        "metrics": metrics,
        "precision": round(sum(m["precision"] for m in metrics.values()) / n, 4),
        "recall": round(sum(m["recall"] for m in metrics.values()) / n, 4),
        "f1": round(sum(m["f1"] for m in metrics.values()) / n, 4),
    }


def load_examples(db: Session) -> list[Example]:
    rows = db.scalars(select(DatasetEntry).order_by(DatasetEntry.id)).all()
    return [Example(normalize_text(r.text), r.label, r.source, r.feedback_id) for r in rows]


def evaluate_ruleset(db: Session, ruleset: Ruleset) -> Evaluation:
    result = compute_metrics(ruleset.rules, load_examples(db))
    evaluation = Evaluation(ruleset_version=ruleset.version, **result)
    db.add(evaluation)
    db.flush()
    return evaluation


# ---------------------------------------------------------------- mined rules

_ESCAPE = set("\\^$.|?*+()[]{}/")
_APOSTROPHES = set("'\u2019\u2018")
_TOKEN = re.compile(r"\d+|\s+|.", re.DOTALL)


def _truncate_at_word(text: str, limit: int = MINED_MAX_CHARS) -> str:
    if len(text) <= limit:
        return text
    cut = text[:limit]
    if text[limit] != " " and " " in cut:
        cut = cut.rsplit(" ", 1)[0]
    return cut.strip()


def mine_pattern(text: str) -> str:
    """Escaped normalized lowercase text; digit runs -> \\d+, whitespace -> \\s+.

    The output only uses syntax valid in both Python `re` and JavaScript RegExp
    (also with the `u` flag): escapes are limited to regex syntax characters and
    straight/curly apostrophes are matched interchangeably.
    """
    t = _truncate_at_word(normalize_text(text).lower())
    out: list[str] = []
    for tok in _TOKEN.findall(t):
        if tok[0].isdigit() and tok.isdigit():
            out.append(r"\d+")
        elif tok.isspace():
            out.append(r"\s+")
        elif tok in _APOSTROPHES:
            out.append("['\u2019]")
        elif tok in _ESCAPE:
            out.append("\\" + tok)
        else:
            out.append(tok)
    return "".join(out)


def _mined_rule_id(category: str, pattern: str) -> str:
    return f"{category}.learned_{hashlib.sha1(pattern.encode('utf-8')).hexdigest()[:8]}"


def _quote(text: str, limit: int = 70) -> str:
    return f"\u201c{text if len(text) <= limit else text[: limit - 1] + '\u2026'}\u201d"


# ---------------------------------------------------------------- build


def get_active(db: Session) -> Ruleset | None:
    return db.scalars(select(Ruleset).where(Ruleset.status == "active").order_by(Ruleset.version.desc())).first()


def build_rules(active_doc: dict, examples: list[Example]) -> tuple[dict, list[str]]:
    """Pure function: derive a new ruleset document + plain-English changelog."""
    doc = copy.deepcopy(active_doc)
    rules: list[dict] = doc.setdefault("rules", [])
    changelog: list[str] = []

    # Step 2: re-weight / disable existing rules based on dataset precision.
    for rule in rules:
        rid = rule.get("id", "?")
        if compile_pattern(str(rule.get("pattern", ""))) is None:
            changelog.append(f"Skipped rule {rid}: its pattern is not a valid regular expression.")
            continue
        tp = fp = 0
        for ex in examples:
            if rule_matches(rule, ex.text):
                if ex.label == rule.get("category"):
                    tp += 1
                else:
                    fp += 1
        if tp + fp == 0:
            # No evidence in the dataset for this rule: leave it untouched.
            continue
        precision = (tp + 1) / (tp + fp + 2)
        old = float(rule.get("weight", 0))
        new = min(max(round(0.5 * old + 0.5 * precision, 2), MIN_WEIGHT), MAX_WEIGHT)
        evidence = f"{tp} correct and {fp} incorrect match{'es' if fp != 1 else ''} in the dataset"
        if abs(new - old) >= 0.005:
            direction = "Raised" if new > old else "Lowered"
            changelog.append(
                f"{direction} the weight of rule {rid} ({CATEGORY_LABELS.get(rule.get('category'), rule.get('category'))}) "
                f"from {old:.2f} to {new:.2f} ({evidence}, smoothed precision {precision:.2f})."
            )
            rule["weight"] = new
        if rule.get("enabled", True) and fp >= 2 and precision < 0.35:
            rule["enabled"] = False
            changelog.append(
                f"Disabled rule {rid}: it flagged {fp} examples that are not "
                f"{CATEGORY_LABELS.get(rule.get('category'), rule.get('category'))} "
                f"and only {tp} that are (smoothed precision {precision:.2f})."
            )

    # Step 3: add rules for labeled examples that no enabled rule of their category catches.
    existing_patterns = {r.get("pattern") for r in rules}
    for ex in examples:
        if ex.label not in CATEGORIES:
            continue
        if any(
            r.get("enabled", True) and r.get("category") == ex.label and rule_matches(r, ex.text)
            for r in rules
        ):
            continue
        pattern = mine_pattern(ex.text)
        if not pattern or pattern in existing_patterns or compile_pattern(pattern) is None:
            continue
        source = f"feedback:{ex.feedback_id}" if ex.feedback_id else "seed"
        origin = "validated user feedback" if ex.feedback_id else "the labeled seed dataset"
        rid = _mined_rule_id(ex.label, pattern)
        rules.append(
            {
                "id": rid,
                "category": ex.label,
                "pattern": pattern,
                "weight": MINED_RULE_WEIGHT,
                "reason": f"Matches wording confirmed as {CATEGORY_LABELS[ex.label]} through {origin}.",
                "enabled": True,
                "source": source,
            }
        )
        existing_patterns.add(pattern)
        changelog.append(
            f"Added rule {rid} ({CATEGORY_LABELS[ex.label]}) learned from {origin} "
            f"to catch {_quote(ex.text)}, which no existing rule detected."
        )

    if not changelog:
        changelog.append("No changes: every rule already agrees with the current dataset.")
    return doc, changelog


def build_draft(db: Session) -> tuple[Ruleset, Ruleset, list[str]]:
    """Create a new draft ruleset from the active one. Returns (draft, active, changelog)."""
    active = get_active(db)
    if active is None:
        raise LookupError("There is no active ruleset to build from.")
    examples = load_examples(db)
    doc, changelog = build_rules(active.rules, examples)
    next_version = (db.scalar(select(func.max(Ruleset.version))) or 0) + 1
    doc["version"] = next_version
    draft = Ruleset(
        version=next_version,
        rules=doc,
        status="draft",
        parent_version=active.version,
        changelog=changelog,
    )
    db.add(draft)
    db.flush()
    return draft, active, changelog
