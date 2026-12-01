"""Idempotent startup seeding: ruleset v1 and the labeled seed dataset."""

from __future__ import annotations

import json
import logging
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import DatasetEntry, Ruleset
from .scoring import LABELS, normalize_text

log = logging.getLogger(__name__)


def seed_ruleset(db: Session, path: Path) -> Ruleset | None:
    """Insert v1 from the extension's bundled ruleset when the table is empty."""
    if db.scalar(select(func.count(Ruleset.id))):
        return None
    if not path.is_file():
        log.warning("No rulesets in DB and seed ruleset %s not found; skipping ruleset seed.", path)
        return None
    doc = json.loads(path.read_text(encoding="utf-8"))
    version = int(doc.get("version", 1))
    doc["version"] = version
    ruleset = Ruleset(
        version=version,
        rules=doc,
        status="active",
        parent_version=None,
        changelog=[f"Initial ruleset v{version} loaded from extension/rules/default.json."],
    )
    db.add(ruleset)
    db.commit()
    log.info("Seeded ruleset v%s with %d rules.", version, len(doc.get("rules", [])))
    return ruleset


def seed_dataset(db: Session, path: Path) -> int:
    """Load the curated labeled dataset when the dataset table is empty."""
    if db.scalar(select(func.count(DatasetEntry.id))):
        return 0
    if not path.is_file():
        log.warning("Seed dataset %s not found; skipping dataset seed.", path)
        return 0
    items = json.loads(path.read_text(encoding="utf-8"))
    seen: set[tuple[str, str]] = set()
    added = 0
    for item in items:
        text = normalize_text(str(item.get("text", "")))
        label = item.get("label")
        if not text or label not in LABELS or (text.lower(), label) in seen:
            continue
        seen.add((text.lower(), label))
        db.add(DatasetEntry(text=text, label=label, source="seed"))
        added += 1
    db.commit()
    log.info("Seeded %d dataset entries.", added)
    return added
